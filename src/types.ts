export interface Candle {
  /** Open time, ms epoch. */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  /** Base-asset volume. */
  v: number;
}

export interface FundingPoint {
  t: number;
  /** Funding rate per 8h interval, as a fraction (0.0001 = 0.01%). */
  rate: number;
}

export type Side = "long" | "short";
export type Direction = Side | "neutral";
export type Regime = "trending" | "mean_reverting" | "high_vol" | "crisis";

export const CANDLE_MS = 15 * 60 * 1000;
