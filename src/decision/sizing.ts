import type { Config } from "../config.ts";

/** Kelly fraction for a bet that loses 1R or wins bR with probability p. */
export const kellyFraction = (p: number, b: number) => p - (1 - p) / b;

export interface SizeInput {
  equity: number;
  entry: number;
  stop: number;
  /** Calibrated probability of hitting TP before SL. */
  pWin: number;
  rr: number;
  /** True once the model has enough out-of-sample signals (SPEC §6). */
  calibrated: boolean;
  step: number;
  minQty: number;
  minNotional: number;
}

export interface SizeResult {
  qty: number;
  /** % of equity lost if the stop is hit. */
  riskPct: number;
  kelly: number;
  reason: string;
}

const zero = (kelly: number, reason: string): SizeResult => ({ qty: 0, riskPct: 0, kelly, reason });

export function positionSize(x: SizeInput, cfg: Config): SizeResult {
  const perUnit = Math.abs(x.entry - x.stop);
  if (![x.equity, x.entry, x.stop, x.pWin, x.rr].every(Number.isFinite) || x.equity <= 0 || x.entry <= 0 || perUnit <= 0)
    return zero(NaN, "invalid input");
  const kelly = kellyFraction(x.pWin, x.rr);
  if (!(kelly > 0)) return zero(kelly, "kelly <= 0");

  const riskPct = x.calibrated
    ? Math.min(cfg.strategy.kellyFraction * kelly * 100, cfg.risk.riskPerTradePct)
    : cfg.risk.minRiskPct;
  let qty = (x.equity * riskPct) / 100 / perUnit;
  let reason = x.calibrated ? "fractional kelly" : "fixed minimum (not yet calibrated)";

  const maxQty = (x.equity * cfg.risk.maxLeverage) / x.entry;
  if (qty > maxQty) {
    qty = maxQty;
    reason += ", leverage cap";
  }
  qty = Math.floor(qty / x.step + 1e-9) * x.step;
  qty = Number(qty.toFixed(10));
  if (qty < x.minQty || qty * x.entry < x.minNotional) return zero(kelly, "below exchange minimum");
  return { qty, riskPct: (qty * perUnit * 100) / x.equity, kelly, reason };
}
