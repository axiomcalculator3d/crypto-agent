import type { Config } from "../config.ts";
import { decide } from "../decision/gate.ts";
import { modelVector } from "../features/features.ts";
import { tripleBarrierLabels } from "../labels/tripleBarrier.ts";
import { judge, type ReflexModel, type Sample, trainReflex } from "../reflex/reflex.ts";
import type { TrainOpts } from "../reflex/logistic.ts";
import type { Verdict } from "../reflex/types.ts";
import type { Direction } from "../types.ts";
import { CANDLE_MS } from "../types.ts";
import type { SimAsset, VerdictFn } from "./simulator.ts";

export interface LabeledSample extends Sample {
  symbol: string;
  i: number;
}

/** One sample per candle with features and a full-horizon label, pooled across assets, sorted by time. */
export function buildSamples(assets: SimAsset[], cfg: Config): LabeledSample[] {
  const out: LabeledSample[] = [];
  for (const a of assets) {
    const atr = a.features.map((f) => f?.atr ?? NaN);
    const labels = tripleBarrierLabels(a.candles, atr, cfg.strategy);
    a.features.forEach((f, i) => {
      const y = labels[i];
      if (f && y) out.push({ x: modelVector(f), y, t: a.candles[i]!.t, symbol: a.symbol, i });
    });
  }
  return out.sort((x, y) => x.t - y.t || x.symbol.localeCompare(y.symbol));
}

export interface Fold {
  trainFrom: number;
  /** Last allowed sample time; its label window ends before testStart. */
  trainTo: number;
  testStart: number;
  testEnd: number;
  trainSamples: number;
  signals: number;
  calibrated: boolean;
  model: ReflexModel;
}

export interface OosPoint {
  t: number;
  symbol: string;
  pLong: number;
  pShort: number;
  y: Direction;
}

export interface WalkForwardResult {
  folds: Fold[];
  verdictFn: VerdictFn;
  oos: OosPoint[];
  firstTest: number;
}

export interface WfOpts {
  trainDays: number;
  testDays: number;
  /** Keep every n-th training sample (speed). */
  stride?: number;
  train?: TrainOpts;
}

const DAY = 86_400_000;

export function walkForward(assets: SimAsset[], cfg: Config, o: WfOpts): WalkForwardResult {
  const samples = buildSamples(assets, cfg);
  if (samples.length === 0) throw new Error("no samples");
  const purgeMs = (cfg.strategy.horizon + 1) * CANDLE_MS;
  const lastT = Math.max(...assets.map((a) => a.candles.at(-1)!.t));
  const firstTest = Math.ceil((samples[0]!.t + o.trainDays * DAY) / DAY) * DAY;
  const verdicts = new Map<string, Map<number, { verdict: Verdict; calibrated: boolean }>>();
  for (const a of assets) verdicts.set(a.symbol, new Map());
  const folds: Fold[] = [];
  const oos: OosPoint[] = [];
  const labelAt = new Map(samples.map((s) => [`${s.symbol}:${s.i}`, s.y]));
  let cumulativeSignals = 0;

  for (let testStart = firstTest; testStart <= lastT; testStart += o.testDays * DAY) {
    const testEnd = testStart + o.testDays * DAY;
    const trainFrom = testStart - o.trainDays * DAY;
    const trainTo = testStart - purgeMs;
    const stride = o.stride ?? 1;
    const train = samples.filter((s, k) => s.t >= trainFrom && s.t <= trainTo && k % stride === 0);
    if (train.length < 1000) continue;
    const model = trainReflex(train, cfg, o.train, purgeMs);
    const calibrated = cumulativeSignals >= cfg.strategy.minOosSignals;
    model.oosSignals = cumulativeSignals;
    let signals = 0;
    for (const a of assets) {
      const vm = verdicts.get(a.symbol)!;
      a.candles.forEach((c, i) => {
        if (c.t < testStart || c.t >= testEnd) return;
        const f = a.features[i];
        if (!f) return;
        const verdict = judge(model, f, cfg);
        vm.set(i, { verdict, calibrated });
        const d = decide({ verdict, risk: { state: "safe", canOpen: true }, position: null, inWatchlist: true }, cfg.strategy);
        if (d.action === "enter") signals++;
        const y = labelAt.get(`${a.symbol}:${i}`);
        if (y) oos.push({ t: c.t, symbol: a.symbol, pLong: verdict.direction.probabilities.long, pShort: verdict.direction.probabilities.short, y });
      });
    }
    cumulativeSignals += signals;
    folds.push({ trainFrom, trainTo, testStart, testEnd, trainSamples: train.length, signals, calibrated, model });
  }
  const verdictFn: VerdictFn = (symbol, i) => verdicts.get(symbol)?.get(i) ?? null;
  return { folds, verdictFn, oos, firstTest };
}

/** Reliability table and Brier score vs the base-rate forecast. */
export function calibrationReport(points: { p: number; y: number }[], bins = 10) {
  const n = points.length || 1;
  const base = points.reduce((s, x) => s + x.y, 0) / n;
  const brier = points.reduce((s, x) => s + (x.p - x.y) ** 2, 0) / n;
  const brierBase = points.reduce((s, x) => s + (base - x.y) ** 2, 0) / n;
  const table = Array.from({ length: bins }, (_, b) => {
    const lo = b / bins;
    const hi = (b + 1) / bins;
    const inBin = points.filter((x) => x.p >= lo && (x.p < hi || (b === bins - 1 && x.p <= 1)));
    const m = inBin.length;
    return {
      bin: `${lo.toFixed(1)}-${hi.toFixed(1)}`,
      n: m,
      predicted: m ? inBin.reduce((s, x) => s + x.p, 0) / m : NaN,
      observed: m ? inBin.reduce((s, x) => s + x.y, 0) / m : NaN,
    };
  });
  return { n: points.length, baseRate: base, brier, brierBase, skill: brierBase > 0 ? 1 - brier / brierBase : 0, table };
}
