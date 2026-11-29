import { ema } from "../features/indicators.ts";
import type { Regime } from "../types.ts";

export interface DailyCandle {
  t: number;
  c: number;
}

export interface AssetTrend {
  price: number;
  ret7dPct: number;
  ret30dPct: number;
  ema50: number;
  ema200: number;
  /** EMA50 vs EMA200 gap, %. */
  emaGapPct: number;
  /** Annualized realized vol of daily returns: last 30d and last 365d. */
  vol30: number;
  vol365: number;
}

function vol(closes: number[], n: number): number {
  const r = closes.slice(-n - 1).map((c, i, a) => (i === 0 ? 0 : Math.log(c / a[i - 1]!))).slice(1);
  const m = r.reduce((s, x) => s + x, 0) / (r.length || 1);
  return Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / (r.length || 1)) * Math.sqrt(365) * 100;
}

export function assetTrend(daily: DailyCandle[]): AssetTrend {
  const closes = daily.map((d) => d.c);
  const last = closes.at(-1)!;
  const e50 = ema(closes, 50).at(-1)!;
  const e200 = ema(closes, 200).at(-1)!;
  return {
    price: last,
    ret7dPct: (last / closes.at(-8)! - 1) * 100,
    ret30dPct: (last / closes.at(-31)! - 1) * 100,
    ema50: e50,
    ema200: e200,
    emaGapPct: (e50 / e200 - 1) * 100,
    vol30: vol(closes, 30),
    vol365: vol(closes, Math.min(365, closes.length - 1)),
  };
}

export interface MarketInputs {
  btc: AssetTrend;
  eth: AssetTrend;
  btcDominancePct: number;
  totalMcapUsd: number;
  stablecoinSupplyUsd: number;
  stablecoinChange7dPct: number;
  stablecoinChange30dPct: number;
  /** Average 8h funding over the last 7 days, %, BTC and ETH. */
  fundingAvg7dPct: { btc: number; eth: number };
  /** Open interest change over 30 days, %, BTC and ETH (null if unavailable). */
  oiChange30dPct: { btc: number | null; eth: number | null };
}

export interface MarketRegime {
  regime: Regime;
  bias: "bullish" | "bearish" | "neutral";
  reasons: string[];
}

/** Rules on BTC (with ETH confirmation). Thresholds are documented in the reasons. */
export function classifyMarket(m: MarketInputs): MarketRegime {
  const r: string[] = [];
  const b = m.btc;
  const volRatio = b.vol30 / (b.vol365 || 1);
  let regime: Regime;
  if (b.ret7dPct < -15 && volRatio > 1.5) {
    regime = "crisis";
    r.push(`BTC caiu ${b.ret7dPct.toFixed(1)}% em 7d com vol 30d ${volRatio.toFixed(2)}× a de 1 ano (crise: < -15% e > 1,5×)`);
  } else if (volRatio > 1.4) {
    regime = "high_vol";
    r.push(`vol 30d do BTC ${volRatio.toFixed(2)}× a de 1 ano (> 1,4×)`);
  } else if (Math.abs(b.emaGapPct) > 5 && Math.sign(b.emaGapPct) === Math.sign(b.ret30dPct) && Math.sign(b.price - b.ema200) === Math.sign(b.emaGapPct)) {
    regime = "trending";
    r.push(`EMA50 ${b.emaGapPct > 0 ? "acima" : "abaixo"} da EMA200 em ${Math.abs(b.emaGapPct).toFixed(1)}% (> 5%), preço e retorno de 30d (${b.ret30dPct.toFixed(1)}%) no mesmo sentido`);
  } else {
    regime = "mean_reverting";
    r.push(`sem tendência clara: gap EMA50/200 ${b.emaGapPct.toFixed(1)}%, retorno 30d ${b.ret30dPct.toFixed(1)}%, vol ${volRatio.toFixed(2)}× normal`);
  }
  let score = 0;
  score += Math.sign(b.price - b.ema200);
  score += Math.sign(m.eth.price - m.eth.ema200);
  score += m.stablecoinChange30dPct > 1 ? 1 : m.stablecoinChange30dPct < -1 ? -1 : 0;
  score += Math.sign(b.ret30dPct) * (Math.abs(b.ret30dPct) > 5 ? 1 : 0);
  const bias = score >= 2 ? "bullish" : score <= -2 ? "bearish" : "neutral";
  r.push(`viés ${bias} (pontos ${score}: BTC e ETH vs EMA200, liquidez de stablecoins 30d ${m.stablecoinChange30dPct.toFixed(2)}%, retorno 30d do BTC)`);
  if (m.fundingAvg7dPct.btc > 0.03) r.push(`funding médio do BTC alto (${m.fundingAvg7dPct.btc.toFixed(4)}%/8h): posicionamento comprado lotado`);
  if (m.fundingAvg7dPct.btc < 0) r.push(`funding médio do BTC negativo (${m.fundingAvg7dPct.btc.toFixed(4)}%/8h): mercado pagando para ficar vendido`);
  return { regime, bias, reasons: r };
}
