import { describe, expect, it } from "vitest";
import { simulate, metrics, type SimAsset } from "../src/backtest/simulator.ts";
import { loadConfig } from "../src/config.ts";
import type { FeatureRow } from "../src/features/features.ts";
import type { Verdict } from "../src/reflex/types.ts";
import type { Candle, Side } from "../src/types.ts";
import { CANDLE_MS } from "../src/types.ts";

const cfg = loadConfig({ strategy: { slippagePct: 0, takerFeePct: 0 } });
const T0 = 1_700_006_400_000; // aligned to a UTC day? not needed

const candle = (i: number, o: number, h: number, l: number, c: number): Candle => ({ t: T0 + i * CANDLE_MS, o, h, l, c, v: 1 });
const feat = (atr = 1) => ({ atr } as FeatureRow);

function asset(symbol: string, cs: Candle[]): SimAsset {
  return { symbol, candles: cs, features: cs.map(() => feat()), funding: [] };
}

const v = (side: Side | "neutral", p = 0.95): Verdict => ({
  regime: { choice: "trending", probabilities: { trending: 1, mean_reverting: 0, high_vol: 0, crisis: 0 } },
  direction: {
    choice: side,
    probabilities: side === "long" ? { long: p, short: 0, neutral: 1 - p } : side === "short" ? { long: 0, short: p, neutral: 1 - p } : { long: 0, short: 0, neutral: 1 },
    confidence: side === "neutral" ? 1 : (p - 1 / 3) / (2 / 3),
  },
  toxicFlow: { p: 0, value: false },
  setupQuality: { long: 3, short: 3 },
});

/** Enter long once at index `at`, neutral otherwise. */
const enterOnceAt = (at: number, side: Side = "long") => (_s: string, i: number) => ({ verdict: v(i === at ? side : "neutral"), calibrated: true });

describe("simulator", () => {
  it("long hits target: pnl = qty * (tp - entry)", () => {
    // entry 100, atr 1 -> stop 98.5 (1.5 risk), tp 103. p=0.95 -> kelly capped at 1% -> risk $100 -> qty 66.67 (lev cap 300)
    const cs = [candle(0, 100, 100, 100, 100), candle(1, 100, 103.5, 99, 103), candle(2, 103, 103, 103, 103)];
    const r = simulate([asset("A", cs)], enterOnceAt(0), cfg);
    expect(r.trades).toHaveLength(1);
    const t = r.trades[0]!;
    expect(t.reason).toBe("target");
    expect(t.qty).toBeCloseTo(100 / 1.5, 6);
    expect(t.pnl).toBeCloseTo(t.qty * 3, 6);
    expect(t.r).toBeCloseTo(2, 6);
    expect(r.finalEquity).toBeCloseTo(10_200, 4);
  });

  it("a candle touching both stop and target is a stop", () => {
    const cs = [candle(0, 100, 100, 100, 100), candle(1, 100, 104, 98, 100)];
    const r = simulate([asset("A", cs)], enterOnceAt(0), cfg);
    expect(r.trades[0]!.reason).toBe("stop");
    expect(r.trades[0]!.r).toBeCloseTo(-1, 6);
  });

  it("a gap through the stop fills at the open (worse than the stop)", () => {
    const cs = [candle(0, 100, 100, 100, 100), candle(1, 97, 97.5, 96, 97)];
    const t = simulate([asset("A", cs)], enterOnceAt(0), cfg).trades[0]!;
    expect(t.exit).toBe(97);
    expect(t.r).toBeCloseTo(-2, 6);
  });

  it("charges fees and slippage", () => {
    const c2 = loadConfig({ strategy: { slippagePct: 0.1, takerFeePct: 0.05 } });
    const cs = [candle(0, 100, 100, 100, 100), candle(1, 100, 104, 99.9, 103), candle(2, 103, 103, 103, 103)];
    const t = simulate([asset("A", cs)], enterOnceAt(0), c2).trades[0]!;
    expect(t.entry).toBeCloseTo(100.1, 9);
    expect(t.pnl).toBeLessThan(t.qty * 3);
  });

  it("long pays positive funding", () => {
    const cs = [candle(0, 100, 100, 100, 100), candle(1, 100, 100.5, 99.5, 100), candle(2, 100, 103.5, 99.9, 103)];
    const a = { ...asset("A", cs), funding: [{ t: cs[1]!.t + 60_000, rate: 0.001 }] };
    const t = simulate([a], enterOnceAt(0), cfg).trades[0]!;
    expect(t.pnl).toBeCloseTo(t.qty * 3 - 0.001 * t.qty * 100, 6);
  });

  it("respects max positions across assets", () => {
    const flat = (n: number) => Array.from({ length: n }, (_, i) => candle(i, 100, 100.2, 99.8, 100));
    const assets = ["A", "B", "C", "D"].map((s) => asset(s, flat(5)));
    const r = simulate(assets, () => ({ verdict: v("long"), calibrated: true }), cfg);
    const open = new Set(r.trades.map((t) => t.symbol));
    expect(open.size).toBe(3);
  });

  it("time stop closes after the horizon", () => {
    const c = loadConfig({ strategy: { horizon: 3, slippagePct: 0, takerFeePct: 0 } });
    const cs = Array.from({ length: 8 }, (_, i) => candle(i, 100, 100.2, 99.8, 100));
    const t = simulate([asset("A", cs)], enterOnceAt(0), c).trades[0]!;
    expect(t.reason).toContain("time stop");
  });

  it("a string of stops is halted by near_limit before the kill switch", () => {
    // every candle stops longs out; candles 6h apart so the 3% daily halt resets each day
    const sixH = 6 * 3600_000;
    const cs: Candle[] = [{ t: T0, o: 100, h: 100, l: 100, c: 100, v: 1 }];
    for (let i = 1; i < 60; i++) {
      const p = 100 - i * 0.2;
      cs.push({ t: T0 + i * sixH, o: p + 0.2, h: p + 0.2, l: p - 3, c: p, v: 1 });
    }
    const r = simulate([asset("A", cs)], () => ({ verdict: v("long"), calibrated: true }), cfg);
    expect(r.killed).toBe(false);
    expect(metrics(r).maxDrawdownPct).toBeLessThan(10);
    expect(r.holdReasons["risk near_limit"]).toBeGreaterThan(0);
  });

  it("a gap that breaks the 10% drawdown latches the kill switch and blocks all entries", () => {
    const cs = [
      candle(0, 100, 100, 100, 100),
      candle(1, 80, 80, 79, 80), // gap far through the stop: ~ -13% equity
      ...Array.from({ length: 10 }, (_, i) => candle(i + 2, 80, 80.2, 79.8, 80)),
    ];
    const r = simulate([asset("A", cs)], () => ({ verdict: v("long"), calibrated: true }), cfg);
    expect(r.killed).toBe(true);
    expect(r.trades).toHaveLength(1);
    expect(r.holdReasons["risk kill"]).toBeGreaterThan(0);
  });
});
