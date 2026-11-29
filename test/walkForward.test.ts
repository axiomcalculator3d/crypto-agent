import { describe, expect, it } from "vitest";
import type { SimAsset } from "../src/backtest/simulator.ts";
import { buildSamples, calibrationReport, walkForward } from "../src/backtest/walkForward.ts";
import { loadConfig } from "../src/config.ts";
import { computeFeatures } from "../src/features/features.ts";
import { CANDLE_MS } from "../src/types.ts";
import { synthCandles, synthFunding } from "./helpers.ts";

const cfg = loadConfig();
const mk = (symbol: string, seed: number): SimAsset => {
  const candles = synthCandles(4000, seed);
  const funding = synthFunding(candles);
  return { symbol, candles, funding, features: computeFeatures(candles, funding) };
};

describe("walk-forward", () => {
  const assets = [mk("A", 1), mk("B", 2)];
  const wf = walkForward(assets, cfg, { trainDays: 20, testDays: 4, train: { iters: 30 } });

  it("produces sequential, non-overlapping test folds", () => {
    expect(wf.folds.length).toBeGreaterThan(0);
    for (let k = 1; k < wf.folds.length; k++) expect(wf.folds[k]!.testStart).toBe(wf.folds[k - 1]!.testEnd);
  });

  it("purges: no training label window reaches into its test fold", () => {
    for (const f of wf.folds) {
      expect(f.trainTo + (cfg.strategy.horizon + 1) * CANDLE_MS).toBeLessThanOrEqual(f.testStart);
      expect(f.model.trainedTo).toBeLessThanOrEqual(f.trainTo);
    }
  });

  it("gives no verdict before the first test fold", () => {
    const a = assets[0]!;
    const firstFold = wf.folds[0]!.testStart;
    a.candles.forEach((c, i) => {
      if (c.t < firstFold) expect(wf.verdictFn("A", i)).toBeNull();
    });
  });

  it("samples have labels only with a full horizon", () => {
    const s = buildSamples(assets, cfg);
    const lastA = assets[0]!.candles.length - 1;
    expect(s.filter((x) => x.symbol === "A").every((x) => x.i + cfg.strategy.horizon < lastA + 1)).toBe(true);
  });

  it("calibration report: perfect forecasts have skill 1", () => {
    const r = calibrationReport([{ p: 1, y: 1 }, { p: 0, y: 0 }, { p: 1, y: 1 }, { p: 0, y: 0 }]);
    expect(r.brier).toBe(0);
    expect(r.skill).toBe(1);
  });
});
