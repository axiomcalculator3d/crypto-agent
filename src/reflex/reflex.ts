import type { Config } from "../config.ts";
import { type FeatureRow, FEATURE_NAMES, modelVector } from "../features/features.ts";
import type { Direction, Regime } from "../types.ts";
import { fitIsotonic, type Isotonic, predictIsotonic } from "./isotonic.ts";
import { type LogisticModel, predictProba, trainLogistic, type TrainOpts } from "./logistic.ts";
import { regimeProbs, setupQuality, toxicFlow } from "./rules.ts";
import type { Verdict } from "./types.ts";

export const CLASSES: Direction[] = ["long", "short", "neutral"];

export interface Sample {
  x: number[];
  y: Direction;
  /** Candle open time; samples must be sorted by it. */
  t: number;
}

export interface ReflexModel {
  version: 1;
  features: readonly string[];
  logistic: LogisticModel;
  calibration: { long: Isotonic; short: Isotonic };
  /** Number of out-of-sample samples the calibration was fitted on. */
  calibSamples: number;
  /** Out-of-sample signals that passed the gate (set by the backtest; enables Kelly). */
  oosSignals: number;
  trainedFrom: number;
  trainedTo: number;
}

/**
 * Fit the logistic model on the first 80% (by time) and the isotonic calibration
 * on the last 20%, with `purge` samples dropped in between so no label overlaps.
 */
export function trainReflex(samples: Sample[], cfg: Config, opts: TrainOpts = {}, purgeMs = 0): ReflexModel {
  if (samples.length < 50) throw new Error(`not enough samples to train (${samples.length})`);
  const cut = Math.floor(samples.length * 0.8);
  const fit = samples.slice(0, cut);
  const fitEnd = fit.at(-1)!.t;
  const cal = samples.slice(cut).filter((s) => s.t > fitEnd + purgeMs);
  if (cal.length < 20) throw new Error("not enough calibration samples after purge");
  const y = fit.map((s) => CLASSES.indexOf(s.y));
  // rebalance so the rare long/short classes are not drowned by neutral
  const counts = CLASSES.map((_, c) => y.filter((v) => v === c).length || 1);
  const classWeights = counts.map((n) => fit.length / (CLASSES.length * n));
  const logistic = trainLogistic(fit.map((s) => s.x), y, CLASSES.length, { classWeights, ...opts });
  const raw = cal.map((s) => predictProba(logistic, s.x));
  const minBlock = Math.max(20, Math.round(cal.length / 50));
  const calibration = {
    long: fitIsotonic(raw.map((p) => p[0]!), cal.map((s) => Number(s.y === "long")), minBlock),
    short: fitIsotonic(raw.map((p) => p[1]!), cal.map((s) => Number(s.y === "short")), minBlock),
  };
  void cfg;
  return {
    version: 1,
    features: FEATURE_NAMES,
    logistic,
    calibration,
    calibSamples: cal.length,
    oosSignals: 0,
    trainedFrom: samples[0]!.t,
    trainedTo: samples.at(-1)!.t,
  };
}

/** Calibrated direction probabilities from a model vector. */
export function directionProbs(m: ReflexModel, x: number[]): Record<Direction, number> {
  const raw = predictProba(m.logistic, x);
  let pl = predictIsotonic(m.calibration.long, raw[0]!);
  let ps = predictIsotonic(m.calibration.short, raw[1]!);
  const s = pl + ps;
  if (s > 1) {
    pl /= s;
    ps /= s;
  }
  return { long: pl, short: ps, neutral: 1 - pl - ps };
}

/** The Reflex: one typed verdict per asset per candle. Pure and fast (< 1 ms). */
export function judge(m: ReflexModel, f: FeatureRow, cfg: Config): Verdict {
  const probabilities = directionProbs(m, modelVector(f));
  const choice = (Object.keys(probabilities) as Direction[]).reduce((a, b) =>
    probabilities[b] > probabilities[a] ? b : a,
  );
  const regime = regimeProbs(f);
  const regimeChoice = (Object.keys(regime) as Regime[]).reduce((a, b) => (regime[b] > regime[a] ? b : a));
  return {
    regime: { choice: regimeChoice, probabilities: regime },
    direction: { choice, probabilities, confidence: (probabilities[choice] - 1 / 3) / (2 / 3) },
    toxicFlow: toxicFlow(f, cfg.strategy.toxicThreshold),
    setupQuality: setupQuality(f, cfg.strategy),
  };
}
