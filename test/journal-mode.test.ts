import { describe, expect, it } from "vitest";
import { Journal } from "../src/journal/journal.ts";
import { LIVE_CONFIRM_PHRASE, resolveMode } from "../src/ops/mode.ts";

describe("journal", () => {
  it("round-trips kv, orders, trades, equity", () => {
    const j = new Journal(":memory:");
    expect(j.get("peak", 0)).toBe(0);
    j.set("peak", 123.5);
    expect(j.get("peak", 0)).toBe(123.5);
    expect(j.hasOrder("abc")).toBe(false);
    j.order({ clientId: "abc", ts: 1, symbol: "BTCUSDT", kind: "entry", status: "filled" });
    expect(j.hasOrder("abc")).toBe(true);
    const id = j.openTrade({ symbol: "BTCUSDT", side: "long", qty: 1, entry: 100, entryTs: 10, stop: 98, tp: 104, pWin: 0.5 });
    expect(j.findOpenTrade("BTCUSDT")?.id).toBe(id);
    j.closeTrade(id, 104, 20, 4, "target");
    expect(j.findOpenTrade("BTCUSDT")).toBeNull();
    expect(j.closedTradesSince(0)).toHaveLength(1);
    j.equity(5, 1000);
    expect(j.equitySince(0)).toEqual([{ ts: 5, equity: 1000 }]);
    j.close();
  });
});

describe("live mode locks", () => {
  const today = "2026-11-29";
  const liveKeys = { BINANCE_API_KEY: "k", BINANCE_API_SECRET: "s" };
  // the three locks: MODE=live, LIVE_CONFIRM phrase, live.approved dated today+
  const combos: [boolean, boolean, boolean][] = [];
  for (const a of [false, true]) for (const b of [false, true]) for (const c of [false, true]) combos.push([a, b, c]);

  it.each(combos)("MODE=live:%s confirm:%s file:%s", (modeLive, confirm, file) => {
    const r = resolveMode({
      env: { ...liveKeys, MODE: modeLive ? "live" : "paper-sim", LIVE_CONFIRM: confirm ? LIVE_CONFIRM_PHRASE : "" },
      liveApprovedFile: file ? today : null,
      today,
    });
    expect(r.mode).toBe(modeLive && confirm && file ? "live" : "paper-sim");
    if (modeLive && !(confirm && file)) expect(r.warnings[0]).toContain("recusado");
  });

  it("a stale live.approved date does not unlock live", () => {
    const r = resolveMode({ env: { ...liveKeys, MODE: "live", LIVE_CONFIRM: LIVE_CONFIRM_PHRASE }, liveApprovedFile: "2026-11-28", today });
    expect(r.mode).toBe("paper-sim");
  });

  it("live without live keys is refused; falls back to demo when demo keys exist", () => {
    const r = resolveMode({
      env: { MODE: "live", LIVE_CONFIRM: LIVE_CONFIRM_PHRASE, BINANCE_DEMO_API_KEY: "d", BINANCE_DEMO_API_SECRET: "e" },
      liveApprovedFile: today,
      today,
    });
    expect(r.mode).toBe("demo");
  });

  it("demo needs demo keys; default is paper-sim", () => {
    expect(resolveMode({ env: { MODE: "demo" }, liveApprovedFile: null, today }).mode).toBe("paper-sim");
    expect(resolveMode({ env: { MODE: "demo", BINANCE_DEMO_API_KEY: "d", BINANCE_DEMO_API_SECRET: "e" }, liveApprovedFile: null, today }).mode).toBe("demo");
    expect(resolveMode({ env: {}, liveApprovedFile: null, today }).mode).toBe("paper-sim");
  });
});
