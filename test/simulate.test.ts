import { describe, expect, it } from "vitest";
import { DEFAULT_COPY, type TraderTrade } from "../src/copy/engine.ts";
import { NO_FILTERS, QUALITY_FILTERS, type Resolution, simulateCopy } from "../src/copy/simulate.ts";

const cfg = { ...DEFAULT_COPY, bankroll: 1000, feePct: 0, venueFees: false };
let n = 0;
const tt = (o: Partial<TraderTrade>): TraderTrade => ({
  id: String(n++), ts: 100, side: "BUY", tokenId: "A", conditionId: "CA", size: 1000, price: 0.2, title: "m", outcome: "Yes", slug: "s", ...o,
});
const res = (entries: [string, Resolution][]) => new Map(entries);

describe("simulateCopy", () => {
  it("pays a market out on its resolution date and frees the cash", () => {
    // bankroll 1000, cap 5% = 50 per buy; first buy uses 4 (200*2%)
    const trades = [tt({ ts: 100, size: 50000, price: 0.2 }), tt({ ts: 300, tokenId: "B", conditionId: "CB", size: 50000, price: 0.5 })];
    const r = simulateCopy({
      trades, priceAfterDelay: (t) => t.price, cfg,
      resolutions: res([["CA", { resolvedAt: 200, final: { A: 1 } }]]),
    });
    // bought 50 USDC of A at 0.205 -> 243.9 shares -> paid out at ts 200
    expect(r.settledWins).toBe(1);
    expect(r.realized).toBeCloseTo(50 / 0.205 - 50, 6);
    const atSettle = r.curve.find((c) => c.ts === 200)!;
    expect(atSettle.equity).toBeCloseTo(1000 + 50 / 0.205 - 50, 6);
    expect(r.open).toHaveLength(1); // B still open
  });

  it("does not settle a market that resolves after the window", () => {
    const r = simulateCopy({
      trades: [tt({})], priceAfterDelay: (t) => t.price, cfg, to: 150,
      resolutions: res([["CA", { resolvedAt: 200, final: { A: 0 } }]]),
    });
    expect(r.settledLosses).toBe(0);
    expect(r.pnl).toBeCloseTo(0, 9); // open position valued at cost
  });

  it("only copies inside [from, to) but learns the trader's earlier holdings", () => {
    const trades = [tt({ ts: 50, size: 1000 }), tt({ ts: 120, size: 1000 }), tt({ ts: 130, side: "SELL", size: 1000 })];
    const r = simulateCopy({ trades, priceAfterDelay: (t) => t.price, cfg, from: 100, resolutions: new Map() });
    // our copy bought once (ts 120); the trader held 2000 when selling 1000 -> we sell half
    const sell = r.rows.find((x) => x.side === "SELL")!;
    const buy = r.rows.find((x) => x.side === "BUY")!;
    expect(r.rows).toHaveLength(2);
    expect(sell.ourUsdc / sell.ourPrice!).toBeCloseTo((buy.ourUsdc / buy.ourPrice!) / 2, 6);
  });

  it("quality filters: price moved, price band, per-market cap", () => {
    const trades = [
      tt({ price: 0.2 }), // market moved to 0.25 -> skip
      tt({ price: 0.01, size: 100000, tokenId: "C", conditionId: "CC" }), // below 3¢ -> skip (big enough to pass the $1 minimum)
      ...Array.from({ length: 5 }, () => tt({ price: 0.5, size: 100000, tokenId: "D", conditionId: "CD" })), // 50/buy, cap 100 per market
    ];
    const r = simulateCopy({
      trades, cfg, resolutions: new Map(), filters: QUALITY_FILTERS,
      priceAfterDelay: (t) => (t.tokenId === "A" ? 0.25 : t.price),
    });
    expect(r.skipReasons["filtro: preço andou > 2¢"]).toBe(1);
    expect(r.skipReasons["filtro: preço < 3¢"]).toBe(1);
    expect(r.rows.filter((x) => x.action === "copiado").reduce((s, x) => s + x.ourUsdc, 0)).toBeCloseTo(100, 6);
    expect(r.skipReasons["filtro: limite por mercado"]).toBe(3);
    const none = simulateCopy({ trades, cfg, resolutions: new Map(), filters: NO_FILTERS, priceAfterDelay: () => null });
    expect(none.skipped).toBeLessThan(r.skipped);
  });
});
