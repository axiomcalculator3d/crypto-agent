import type { StrategyConfig } from "../config.ts";
import type { FeatureRow } from "../features/features.ts";
import type { Regime, Side } from "../types.ts";

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

function softmax(scores: number[]): number[] {
  const m = Math.max(...scores);
  const e = scores.map((s) => Math.exp(s - m));
  const t = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / t);
}

/** Rule-based regime with soft probabilities. */
export function regimeProbs(f: FeatureRow): Record<Regime, number> {
  const aligned =
    Math.sign(f.trend20_50) === Math.sign(f.trend50_200) && Math.sign(f.trend20_50) === Math.sign(f.slope20);
  const trend = Math.min(3, Math.abs(f.trend20_50) + Math.abs(f.trend50_200) / 2) * (aligned ? 1 : 0.3);
  const vol = Math.max(0, (f.atrRatio - 1) * 3);
  const crisis = Math.max(0, -f.ret16Atr - 4) * Math.max(0, f.atrRatio - 1.3) * 2;
  const meanRev = 1.5 - trend * 0.5;
  const [a, b, c, d] = softmax([trend, meanRev, vol, crisis]);
  return { trending: a!, mean_reverting: b!, high_vol: c!, crisis: d! };
}

/** Probability the recent flow is toxic; value = p >= threshold. */
export function toxicFlow(f: FeatureRow, threshold: number): { p: number; value: boolean } {
  const wick = Math.max(f.upperWick, f.lowerWick) > 0.6 && f.volRatio > 3 ? 1 : -1;
  const s = Math.max(Math.abs(f.fundingZ) - 2.5, wick, Math.abs(f.ret1Atr) - 3);
  const p = sigmoid(3 * s);
  return { p, value: p >= threshold };
}

/** 0..3: count of four confirmations for each side, capped at 3. */
export function setupQuality(f: FeatureRow, cfg: StrategyConfig): Record<Side, number> {
  const room = cfg.rr * cfg.slAtr;
  // a pullback only counts when the short EMA slopes the trade's way
  const near20 = Math.abs(f.dist20) <= 0.75;
  const long =
    Number(f.trend20_50 > 0 && f.trend50_200 > 0) +
    Number(near20 && f.slope20 > 0) +
    Number(f.distHigh96 >= room) +
    Number(f.ret4Atr > 0 && f.volRatio >= 1);
  const short =
    Number(f.trend20_50 < 0 && f.trend50_200 < 0) +
    Number(near20 && f.slope20 < 0) +
    Number(f.distLow96 >= room) +
    Number(f.ret4Atr < 0 && f.volRatio >= 1);
  return { long: Math.min(3, long), short: Math.min(3, short) };
}
