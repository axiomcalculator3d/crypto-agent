import type { Candle, FundingPoint } from "../types.ts";
import { CANDLE_MS } from "../types.ts";
import { atr, ema, rollingMax, rollingMean, rollingMin, rsi } from "./indicators.ts";

export interface FeatureRow {
  t: number;
  close: number;
  atr: number;
  ema20: number;
  ema50: number;
  ema200: number;
  /** Price moves in ATR units. */
  ret1Atr: number;
  ret4Atr: number;
  ret16Atr: number;
  ret96Atr: number;
  dist20: number;
  trend20_50: number;
  trend50_200: number;
  slope20: number;
  /** ATR relative to its 7-day mean (1 = normal). */
  atrRatio: number;
  /** Volume relative to its 24h mean. */
  volRatio: number;
  fundingRate: number;
  fundingZ: number;
  upperWick: number;
  lowerWick: number;
  /** Distance to the 24h high / low, in ATRs. */
  distHigh96: number;
  distLow96: number;
  rsi: number;
}

const ATR_N = 14;
const ATR_AVG_N = 672;
const FUNDING_Z_N = 90;
export const WARMUP = ATR_AVG_N + ATR_N;

export const FEATURE_NAMES = [
  "ret1Atr", "ret4Atr", "ret16Atr", "ret96Atr", "dist20", "trend20_50", "trend50_200", "slope20",
  "atrRatio", "volRatio", "fundingZ", "upperWick", "lowerWick", "distHigh96", "distLow96", "rsi",
] as const;

const clip = (x: number, m = 5) => (Number.isFinite(x) ? Math.max(-m, Math.min(m, x)) : 0);

/** Model inputs: scaled to roughly unit range and clipped to ±5. */
export function modelVector(f: FeatureRow): number[] {
  return [
    clip(f.ret1Atr), clip(f.ret4Atr), clip(f.ret16Atr / 2), clip(f.ret96Atr / 4), clip(f.dist20),
    clip(f.trend20_50), clip(f.trend50_200 / 2), clip(f.slope20), clip(Math.log(f.atrRatio) * 2),
    clip(Math.log(f.volRatio)), clip(f.fundingZ), clip(f.upperWick * 2 - 1), clip(f.lowerWick * 2 - 1),
    clip(f.distHigh96 / 4), clip(f.distLow96 / 4), clip((f.rsi - 50) / 15),
  ];
}

/**
 * Feature row for every candle (null during warmup). Row i uses only candles
 * 0..i and funding published at or before candle i's close.
 */
export function computeFeatures(cs: Candle[], funding: FundingPoint[]): (FeatureRow | null)[] {
  const close = cs.map((c) => c.c);
  const a = atr(cs, ATR_N);
  const aAvg = rollingMean(a.map((x) => (Number.isNaN(x) ? 0 : x)), ATR_AVG_N);
  const e20 = ema(close, 20);
  const e50 = ema(close, 50);
  const e200 = ema(close, 200);
  const vAvg = rollingMean(cs.map((c) => c.v), 96);
  const hi96 = rollingMax(cs.map((c) => c.h), 96);
  const lo96 = rollingMin(cs.map((c) => c.l), 96);
  const r = rsi(close, 14);

  const fund = [...funding].sort((x, y) => x.t - y.t);
  let fi = -1;

  const out: (FeatureRow | null)[] = [];
  for (let i = 0; i < cs.length; i++) {
    const c = cs[i]!;
    const closeTime = c.t + CANDLE_MS;
    while (fi + 1 < fund.length && fund[fi + 1]!.t <= closeTime) fi++;
    if (i < WARMUP) {
      out.push(null);
      continue;
    }
    const at = a[i]!;
    const range = c.h - c.l || 1e-12;
    const window = fund.slice(Math.max(0, fi - FUNDING_Z_N + 1), fi + 1).map((p) => p.rate);
    const rate = fi >= 0 ? fund[fi]!.rate : 0;
    let fz = 0;
    if (window.length >= 10) {
      const m = window.reduce((s, x) => s + x, 0) / window.length;
      const sd = Math.sqrt(window.reduce((s, x) => s + (x - m) ** 2, 0) / window.length);
      fz = sd > 0 ? (rate - m) / sd : 0;
    }
    out.push({
      t: c.t,
      close: c.c,
      atr: at,
      ema20: e20[i]!,
      ema50: e50[i]!,
      ema200: e200[i]!,
      ret1Atr: (c.c - close[i - 1]!) / at,
      ret4Atr: (c.c - close[i - 4]!) / at,
      ret16Atr: (c.c - close[i - 16]!) / at,
      ret96Atr: (c.c - close[i - 96]!) / at,
      dist20: (c.c - e20[i]!) / at,
      trend20_50: (e20[i]! - e50[i]!) / at,
      trend50_200: (e50[i]! - e200[i]!) / at,
      slope20: (e20[i]! - e20[i - 4]!) / at,
      atrRatio: aAvg[i]! > 0 ? at / aAvg[i]! : 1,
      volRatio: vAvg[i]! > 0 ? Math.max(c.v, 1e-12) / vAvg[i]! : 1,
      fundingRate: rate,
      fundingZ: fz,
      upperWick: (c.h - Math.max(c.o, c.c)) / range,
      lowerWick: (Math.min(c.o, c.c) - c.l) / range,
      distHigh96: (hi96[i]! - c.c) / at,
      distLow96: (c.c - lo96[i]!) / at,
      rsi: r[i]!,
    });
  }
  return out;
}
