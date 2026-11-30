import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import type { Exchange, MarketRules } from "../src/exchange/Exchange.ts";
import { type MarketData, PaperSimExchange } from "../src/exchange/paperSim.ts";
import { FEATURE_NAMES, WARMUP } from "../src/features/features.ts";
import { Journal } from "../src/journal/journal.ts";
import { runCycle } from "../src/loop/cycle.ts";
import type { ReflexModel } from "../src/reflex/reflex.ts";
import type { Candle } from "../src/types.ts";
import { CANDLE_MS } from "../src/types.ts";
import { synthCandles, synthFunding } from "./helpers.ts";

const cfg = loadConfig({ strategy: { minSetupQuality: 0 } });
const d = FEATURE_NAMES.length;

/** Model that always says long with p=0.95 (or short), through the real judge(). */
const fixedModel = (side: "long" | "short" | "neutral"): ReflexModel => ({
  version: 1,
  features: FEATURE_NAMES,
  logistic: { k: 3, mean: Array(d).fill(0), std: Array(d).fill(1), w: Array.from({ length: 3 }, () => Array(d + 1).fill(0)) },
  calibration: {
    long: { xs: [1], ys: [side === "long" ? 0.95 : 0.01] },
    short: { xs: [1], ys: [side === "short" ? 0.95 : 0.01] },
  },
  calibSamples: 1000,
  oosSignals: 1000,
  trainedFrom: 0,
  trainedTo: 0,
});

const RULES: MarketRules = { step: 0.001, minQty: 0.001, minNotional: 5, tick: 0.01 };

function setup(opts: { side?: "long" | "short" | "neutral"; candles?: Candle[]; failStop?: boolean } = {}) {
  const base = opts.candles ?? synthCandles(WARMUP + 200, 42, 0, 0.002);
  const nowRef = { t: base.at(-1)!.t + 2 * CANDLE_MS + 5_000 }; // last candle just closed
  const series = { candles: base };
  const md: MarketData = {
    closedCandles: async () => series.candles.filter((c) => c.t + CANDLE_MS <= nowRef.t),
    funding: async () => synthFunding(series.candles),
    price: async () => series.candles.filter((c) => c.t + CANDLE_MS <= nowRef.t).at(-1)!.c,
    rules: async () => RULES,
  };
  const journal = new Journal(":memory:");
  const ex = new PaperSimExchange(md, journal, { startEquity: 10_000, feePct: 0.05, slippagePct: 0.02, now: () => nowRef.t });
  if (opts.failStop) ex.placeStop = async () => {
    throw new Error("algo endpoint down");
  };
  const logs: string[] = [];
  const deps = {
    ex, journal, model: fixedModel(opts.side ?? "long"), cfg, symbols: ["BTCUSDT"],
    now: () => nowRef.t, log: (_l: string, m: string) => void logs.push(m),
  };
  return { deps, ex, journal, nowRef, series, logs };
}

describe("cycle", () => {
  it("enters with a stop and a target, and the journal records it", async () => {
    const { deps, ex, journal } = setup();
    const r = await runCycle(deps);
    expect(r.decisions.find((x) => x.action === "enter")).toBeTruthy();
    const pos = await ex.positions();
    expect(pos).toHaveLength(1);
    expect(await ex.protection("BTCUSDT")).toEqual({ stop: true, tp: true });
    const t = journal.findOpenTrade("BTCUSDT")!;
    expect(t.side).toBe("long");
    expect(t.stop).toBeLessThan(t.entry);
    expect(t.tp).toBeGreaterThan(t.entry);
  });

  it("running the same candle twice does not send a second order", async () => {
    const { deps, ex } = setup();
    await runCycle(deps);
    await runCycle(deps);
    expect(await ex.positions()).toHaveLength(1);
  });

  it("closes the position when the stop cannot be placed", async () => {
    const { deps, ex, journal, logs } = setup({ failStop: true });
    await runCycle(deps);
    expect(await ex.positions()).toHaveLength(0);
    expect(journal.closedTradesSince(0)[0]!.reason).toBe("protection failed");
    expect(logs.join(" ")).toContain("closing the position");
  });

  it("stale data: no verdict, no order", async () => {
    const { deps, ex, nowRef } = setup();
    nowRef.t += 10 * CANDLE_MS; // candles stop arriving
    const md = (ex as unknown as { md: MarketData }).md;
    const frozen = await md.closedCandles("BTCUSDT", 0);
    md.closedCandles = async () => frozen;
    const r = await runCycle(deps);
    expect(r.decisions[0]!.detail).toContain("stale");
    expect(await ex.positions()).toHaveLength(0);
  });

  it("a stop hit on the next candle is settled and journaled", async () => {
    const { deps, ex, journal, nowRef, series } = setup();
    await runCycle(deps);
    const t = journal.findOpenTrade("BTCUSDT")!;
    const last = series.candles.at(-1)!;
    series.candles = [...series.candles, { t: last.t + CANDLE_MS, o: last.c, h: last.c, l: t.stop * 0.99, c: t.stop * 0.995, v: 1000 }];
    nowRef.t += CANDLE_MS;
    deps.model = fixedModel("neutral");
    await runCycle(deps);
    expect(await ex.positions()).toHaveLength(0);
    const closed = journal.closedTradesSince(0);
    expect(closed[0]!.reason).toBe("stop");
    expect(closed[0]!.pnl).toBeLessThan(0);
  });

  it("kill switch latched: flattens and stays flat", async () => {
    const { deps, ex, journal } = setup();
    await runCycle(deps);
    journal.set("killLatched", true);
    const r = await runCycle(deps);
    expect(r.risk).toBe("kill");
    expect(await ex.positions()).toHaveLength(0);
  });

  it("reconcile puts a stop back on an unprotected position", async () => {
    const { deps, ex } = setup();
    await runCycle(deps);
    await ex.cancelProtection("BTCUSDT");
    deps.model = fixedModel("neutral");
    await runCycle(deps);
    expect(await ex.protection("BTCUSDT")).toEqual({ stop: true, tp: true });
  });

  it("reconcile replaces both orders when only the target is missing (no duplicate stops)", async () => {
    const { deps, ex } = setup();
    await runCycle(deps);
    const calls: string[] = [];
    const orig = { cancel: ex.cancelProtection.bind(ex), stop: ex.placeStop.bind(ex), tp: ex.placeTakeProfit.bind(ex) };
    ex.protection = async () => ({ stop: true, tp: false });
    ex.cancelProtection = async (s) => (calls.push("cancel"), orig.cancel(s));
    ex.placeStop = async (s, side, p, id) => (calls.push("stop"), orig.stop(s, side, p, id));
    ex.placeTakeProfit = async (s, side, p, id) => (calls.push("tp"), orig.tp(s, side, p, id));
    deps.model = fixedModel("neutral");
    await runCycle(deps);
    expect(calls).toEqual(["cancel", "stop", "tp"]);
  });

  it("a position closed by the exchange is journaled with the real fill, not an estimate", async () => {
    const { deps, ex, journal } = setup();
    await runCycle(deps);
    const t = journal.findOpenTrade("BTCUSDT")!;
    // the exchange closed it on its own (stop on mark price) and reports the real fill
    (ex as unknown as { save(s: unknown): void }).save({ cash: 10_000, positions: {} });
    (ex as unknown as { exitFill: Exchange["exitFill"] }).exitFill = async () => ({ price: t.entry - 1, ts: 123, pnl: -9.55 });
    deps.model = fixedModel("neutral");
    await runCycle(deps);
    const c = journal.closedTradesSince(0)[0]!;
    expect(c.pnl).toBe(-9.55);
    expect(c.reason).toBe("closed on exchange (stop/target)");
  });

  it("neutral model never trades", async () => {
    const { deps, ex, journal } = setup({ side: "neutral" });
    await runCycle(deps);
    expect(await ex.positions()).toHaveLength(0);
    expect(journal.verdictsSince(0)).toHaveLength(1);
  });
});
