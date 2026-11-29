import { describe, expect, it } from "vitest";
import { computeFeatures, FEATURE_NAMES, modelVector, WARMUP } from "../src/features/features.ts";
import { synthCandles, synthFunding } from "./helpers.ts";

describe("features", () => {
  const cs = synthCandles(1200, 1);
  const fund = synthFunding(cs);

  it("is null during warmup and defined after", () => {
    const f = computeFeatures(cs, fund);
    expect(f[WARMUP - 2]).toBeNull();
    expect(f[WARMUP]).not.toBeNull();
    expect(f.length).toBe(cs.length);
  });

  it("has no lookahead: row i is identical when the series is cut at i", () => {
    const full = computeFeatures(cs, fund);
    for (const i of [WARMUP + 5, 900, 1199]) {
      const cut = cs.slice(0, i + 1);
      const part = computeFeatures(cut, fund.filter((p) => p.t <= cut.at(-1)!.t + 15 * 60_000));
      expect(part[i]).toEqual(full[i]);
    }
  });

  it("uses only funding published by the candle close", () => {
    const f = computeFeatures(cs, fund);
    const i = 1000;
    const close = cs[i]!.t + 15 * 60_000;
    const latest = fund.filter((p) => p.t <= close).at(-1)!;
    expect(f[i]!.fundingRate).toBe(latest.rate);
  });

  it("model vector is finite, clipped and has the documented length", () => {
    const f = computeFeatures(cs, fund);
    for (const row of f.slice(WARMUP)) {
      const v = modelVector(row!);
      expect(v.length).toBe(FEATURE_NAMES.length);
      for (const x of v) {
        expect(Number.isFinite(x)).toBe(true);
        expect(Math.abs(x)).toBeLessThanOrEqual(5);
      }
    }
  });
});
