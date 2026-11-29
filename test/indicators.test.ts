import { describe, expect, it } from "vitest";
import { atr, ema, rollingMax, rollingMean, rollingMin, rsi } from "../src/features/indicators.ts";
import type { Candle } from "../src/types.ts";

const candles = (closes: number[]): Candle[] =>
  closes.map((c, i) => ({ t: i, o: c, h: c + 1, l: c - 1, c, v: 100 }));

describe("indicators", () => {
  it("ema seeds with SMA and is NaN before warmup", () => {
    const e = ema([1, 2, 3, 4, 5], 3);
    expect(e[0]).toBeNaN();
    expect(e[1]).toBeNaN();
    expect(e[2]).toBeCloseTo(2);
    expect(e[3]).toBeCloseTo(3); // 2 + 0.5*(4-2)
    expect(e[4]).toBeCloseTo(4);
  });

  it("rolling mean/max/min", () => {
    expect(rollingMean([1, 2, 3, 4], 2).slice(1)).toEqual([1.5, 2.5, 3.5]);
    expect(rollingMax([1, 3, 2, 0], 2).slice(1)).toEqual([3, 3, 2]);
    expect(rollingMin([1, 3, 2, 0], 2).slice(1)).toEqual([1, 2, 0]);
  });

  it("atr of constant range is the range", () => {
    const a = atr(candles(Array(30).fill(100)), 14);
    expect(a[13]).toBeNaN();
    expect(a[14]).toBeCloseTo(2);
    expect(a[29]).toBeCloseTo(2);
  });

  it("rsi is 100 for straight up and 0 for straight down", () => {
    const up = rsi(Array.from({ length: 30 }, (_, i) => i), 14);
    const down = rsi(Array.from({ length: 30 }, (_, i) => 30 - i), 14);
    expect(up[29]).toBeCloseTo(100);
    expect(down[29]).toBeCloseTo(0);
  });

  it("every indicator is causal: value at i ignores data after i", () => {
    const closes = Array.from({ length: 300 }, (_, i) => 100 + Math.sin(i / 7) * 5 + i * 0.1);
    const full = { e: ema(closes, 20), r: rsi(closes, 14), a: atr(candles(closes), 14) };
    for (const cut of [50, 150, 299]) {
      const part = closes.slice(0, cut + 1);
      expect(ema(part, 20)[cut]).toBeCloseTo(full.e[cut]!, 10);
      expect(rsi(part, 14)[cut]).toBeCloseTo(full.r[cut]!, 10);
      expect(atr(candles(part), 14)[cut]).toBeCloseTo(full.a[cut]!, 10);
    }
  });
});
