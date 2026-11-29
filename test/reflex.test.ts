import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import type { FeatureRow } from "../src/features/features.ts";
import { fitIsotonic, predictIsotonic } from "../src/reflex/isotonic.ts";
import { predictProba, trainLogistic } from "../src/reflex/logistic.ts";
import { judge, trainReflex } from "../src/reflex/reflex.ts";
import { regimeProbs, setupQuality, toxicFlow } from "../src/reflex/rules.ts";
import { rng } from "./helpers.ts";

const cfg = loadConfig();

describe("logistic regression", () => {
  it("learns a separable 3-class problem and is deterministic", () => {
    const r = rng(7);
    const X: number[][] = [];
    const y: number[] = [];
    for (let i = 0; i < 3000; i++) {
      const k = i % 3;
      const cx = [2, -2, 0][k]!;
      const cy = [0, 0, 2][k]!;
      X.push([cx + (r() - 0.5), cy + (r() - 0.5), r()]);
      y.push(k);
    }
    const m = trainLogistic(X, y, 3, { iters: 300 });
    const m2 = trainLogistic(X, y, 3, { iters: 300 });
    expect(m).toEqual(m2);
    let correct = 0;
    X.forEach((x, i) => {
      const p = predictProba(m, x);
      expect(p.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 9);
      if (p.indexOf(Math.max(...p)) === y[i]) correct++;
    });
    expect(correct / X.length).toBeGreaterThan(0.97);
  });
});

describe("isotonic calibration", () => {
  it("is monotonic and matches bin frequencies", () => {
    const r = rng(3);
    const s: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < 20000; i++) {
      const score = r();
      s.push(score);
      ys.push(r() < score * score ? 1 : 0); // true prob = score^2
    }
    const iso = fitIsotonic(s, ys);
    let prev = -1;
    for (let q = 0; q <= 1; q += 0.01) {
      const v = predictIsotonic(iso, q);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
    expect(predictIsotonic(iso, 0.5)).toBeCloseTo(0.25, 1);
    expect(predictIsotonic(iso, 0.9)).toBeCloseTo(0.81, 1);
  });

  it("minBlock stops tiny tail blocks from producing extreme probabilities", () => {
    // 1000 points at base rate 30%, plus 5 lucky high-score points all labelled 1
    const r = rng(5);
    const s: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < 1000; i++) {
      s.push(r() * 0.5);
      ys.push(r() < 0.3 ? 1 : 0);
    }
    for (let i = 0; i < 5; i++) {
      s.push(0.9 + i * 0.01);
      ys.push(1);
    }
    expect(predictIsotonic(fitIsotonic(s, ys), 0.95)).toBe(1);
    const reg = fitIsotonic(s, ys, 100);
    expect(predictIsotonic(reg, 0.95)).toBeLessThan(0.5);
    let prev = -1;
    for (const y of reg.ys) {
      expect(y).toBeGreaterThanOrEqual(prev);
      prev = y;
    }
  });

  it("handles empty input", () => {
    expect(predictIsotonic(fitIsotonic([], []), 0.4)).toBe(0);
  });
});

const row = (over: Partial<FeatureRow> = {}): FeatureRow => ({
  t: 0, close: 100, atr: 1, ema20: 100, ema50: 100, ema200: 100,
  ret1Atr: 0, ret4Atr: 0, ret16Atr: 0, ret96Atr: 0, dist20: 0, trend20_50: 0, trend50_200: 0, slope20: 0,
  atrRatio: 1, volRatio: 1, fundingRate: 0.0001, fundingZ: 0, upperWick: 0.1, lowerWick: 0.1,
  distHigh96: 5, distLow96: 5, rsi: 50, ...over,
});

const top = (p: Record<string, number>) => Object.entries(p).sort((a, b) => b[1] - a[1])[0]![0];

describe("rules", () => {
  it("regime", () => {
    expect(top(regimeProbs(row({ trend20_50: 2, trend50_200: 3, slope20: 0.8 })))).toBe("trending");
    expect(top(regimeProbs(row()))).toBe("mean_reverting");
    expect(top(regimeProbs(row({ atrRatio: 2.2 })))).toBe("high_vol");
    expect(top(regimeProbs(row({ atrRatio: 2.5, ret16Atr: -9, trend20_50: -2, trend50_200: -1, slope20: -1 })))).toBe("crisis");
  });

  it("toxic flow", () => {
    expect(toxicFlow(row(), 0.5).value).toBe(false);
    expect(toxicFlow(row({ fundingZ: 3.2 }), 0.5).value).toBe(true);
    expect(toxicFlow(row({ upperWick: 0.7, volRatio: 4 }), 0.5).value).toBe(true);
    expect(toxicFlow(row({ ret1Atr: -3.5 }), 0.5).value).toBe(true);
  });

  it("setup quality counts confirmations, capped at 3", () => {
    const longSetup = row({ trend20_50: 1, trend50_200: 1, slope20: 0.2, dist20: 0.3, ret4Atr: 0.5, volRatio: 1.3, distHigh96: 4 });
    expect(setupQuality(longSetup, cfg.strategy).long).toBe(3);
    expect(setupQuality(longSetup, cfg.strategy).short).toBeLessThanOrEqual(1);
    expect(setupQuality(row({ dist20: 3, distHigh96: 0.5, distLow96: 0.5 }), cfg.strategy).long).toBe(0);
  });
});

describe("reflex", () => {
  it("trains and returns a valid verdict with probabilities summing to 1", () => {
    const r = rng(11);
    const samples = Array.from({ length: 4000 }, (_, i) => {
      const x = Array.from({ length: 16 }, () => (r() - 0.5) * 2);
      const y = x[0]! > 0.6 ? "long" : x[0]! < -0.6 ? "short" : "neutral";
      return { x, y: y as "long" | "short" | "neutral", t: i };
    });
    const model = trainReflex(samples, cfg, { iters: 150 });
    expect(model.calibration.long.xs.length).toBeGreaterThan(0);
    const v = judge(model, row({ ret1Atr: 3 }), cfg);
    const p = v.direction.probabilities;
    expect(p.long + p.short + p.neutral).toBeCloseTo(1, 9);
    expect(v.direction.choice).toBe("long");
    expect(v.direction.confidence).toBeCloseTo((p.long - 1 / 3) / (2 / 3), 9);
    const rp = v.regime.probabilities;
    expect(rp.trending + rp.mean_reverting + rp.high_vol + rp.crisis).toBeCloseTo(1, 9);
  });
});
