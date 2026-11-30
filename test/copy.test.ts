import { describe, expect, it } from "vitest";
import { CopyBook, DEFAULT_COPY, delayedFillPrice, type TraderTrade, venueFee, venueFeeRate, walkBook } from "../src/copy/engine.ts";

const cfg = { ...DEFAULT_COPY, bankroll: 1000, feePct: 0, venueFees: false };
const tt = (o: Partial<TraderTrade>): TraderTrade => ({
  id: "x", ts: 0, side: "BUY", tokenId: "T", conditionId: "C", size: 1000, price: 0.2, title: "m", outcome: "Yes", slug: "s", ...o,
});

describe("walkBook", () => {
  const asks = [{ price: 0.22, size: 50 }, { price: 0.2, size: 100 }, { price: 0.25, size: 1000 }];
  it("buys cheapest asks first and reports the average", () => {
    const f = walkBook(asks, "buy", { usdc: 30 });
    // 100 @ 0.20 = 20, then 10/0.22 = 45.45 @ 0.22
    expect(f.shares).toBeCloseTo(145.4545, 3);
    expect(f.usdc).toBeCloseTo(30, 9);
    expect(f.avgPrice).toBeCloseTo(30 / 145.4545, 4);
    expect(f.partial).toBe(false);
  });
  it("sells into the highest bids first; partial when the book is thin", () => {
    const bids = [{ price: 0.1, size: 10 }, { price: 0.15, size: 20 }];
    const f = walkBook(bids, "sell", { shares: 50 });
    expect(f.shares).toBe(30);
    expect(f.usdc).toBeCloseTo(4, 9);
    expect(f.partial).toBe(true);
  });
  it("ignores junk levels", () => {
    expect(walkBook([{ price: 1, size: 10 }, { price: 0, size: 5 }], "buy", { usdc: 5 }).shares).toBe(0);
  });
});

describe("CopyBook", () => {
  it("sizes buys by ratio, capped per trade and by cash", () => {
    const b = new CopyBook(cfg);
    expect(b.plan(tt({ size: 1000, price: 0.2 }))).toEqual({ action: "buy", usdc: 4 }); // 200 * 2%
    expect(b.plan(tt({ size: 100000, price: 0.5 }))).toEqual({ action: "buy", usdc: 50 }); // capped at 5% of 1000
    expect(b.plan(tt({ size: 10, price: 0.2 }))).toMatchObject({ action: "skip" }); // $0.04 < $1
    b.cash = 3;
    expect(b.plan(tt({ size: 1000, price: 0.2 }))).toEqual({ action: "buy", usdc: 3 });
  });

  it("copies sells as the same fraction of the trader's position", () => {
    const b = new CopyBook(cfg);
    const buy = tt({ size: 1000, price: 0.2 });
    b.buy(buy, 20, 0.2);
    b.observe(buy);
    const half = tt({ side: "SELL", size: 500, price: 0.3 });
    expect(b.plan(half)).toEqual({ action: "sell", shares: 10 });
    b.observe(half);
    b.sell("T", 10, 0.3);
    expect(b.positions.get("T")!.shares).toBe(10);
    expect(b.realized).toBeCloseTo(10 * 0.1, 9);
  });

  it("skips a sell when we never copied the buy", () => {
    expect(new CopyBook(cfg).plan(tt({ side: "SELL" }))).toEqual({ action: "skip", reason: "sem posição para vender" });
  });

  it("settles winners at $1 and losers at $0", () => {
    const b = new CopyBook(cfg);
    b.buy(tt({ tokenId: "W" }), 100, 0.2);
    b.buy(tt({ tokenId: "L" }), 100, 0.3);
    expect(b.settle("W", 1)).toBeCloseTo(80, 9);
    expect(b.settle("L", 0)).toBeCloseTo(-30, 9);
    expect(b.equity()).toBeCloseTo(1000 + 80 - 30, 9);
    expect(b.positions.size).toBe(0);
  });

  it("charges fees on both sides", () => {
    const b = new CopyBook({ ...cfg, feePct: 0.5 });
    b.buy(tt({}), 100, 0.2); // 20 + 0.10 fee
    expect(b.cash).toBeCloseTo(1000 - 20.1, 9);
    b.sell("T", 100, 0.2); // 20 - 0.10 fee
    expect(b.realized).toBeCloseTo(-0.2, 9);
  });

  it("marks open positions and round-trips through JSON", () => {
    const b = new CopyBook(cfg);
    b.buy(tt({}), 100, 0.2);
    b.observe(tt({}));
    expect(b.equity(new Map([["T", 0.5]]))).toBeCloseTo(1000 - 20 + 50, 9);
    const c = CopyBook.fromJSON(cfg, JSON.parse(JSON.stringify(b.toJSON())));
    expect(c.equity()).toBeCloseTo(b.equity(), 9);
    expect(c.traderShares.get("T")).toBe(1000);
  });
});

describe("venue fee", () => {
  it("crypto 1%, sports and others 5%, scaled by p(1-p)", () => {
    expect(venueFeeRate("Will Bitcoin dip to $50,000 by December 31, 2026?")).toBe(0.01);
    expect(venueFeeRate("Will Real Madrid CF win on 2026-10-14?")).toBe(0.05);
    expect(venueFeeRate("Bitcoin Up or Down - 15 min")).toBe(0.05);
    expect(venueFee("Spread: Yongin FC (-1.5)", 100, 0.2)).toBeCloseTo(100 * 0.05 * 0.2 * 0.8, 9);
  });
});

describe("delayed fill price", () => {
  it("is never better than the trader's price and adds half a cent", () => {
    expect(delayedFillPrice("BUY", 0.2, 0.18)).toBeCloseTo(0.205, 9);
    expect(delayedFillPrice("BUY", 0.2, 0.25)).toBeCloseTo(0.255, 9);
    expect(delayedFillPrice("SELL", 0.5, 0.55)).toBeCloseTo(0.495, 9);
    expect(delayedFillPrice("SELL", 0.5, null)).toBeCloseTo(0.495, 9);
  });
});
