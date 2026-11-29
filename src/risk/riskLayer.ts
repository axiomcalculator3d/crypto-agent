import type { RiskConfig } from "../config.ts";

export type RiskState = "safe" | "near_limit" | "reduce" | "halt" | "kill";

export interface AccountSnapshot {
  equity: number;
  peakEquity: number;
  /** Equity at 00:00 UTC today. */
  dayStartEquity: number;
  openPositions: number;
  /** Set once the drawdown kill switch fired; only the operator clears it. */
  killLatched: boolean;
}

export interface RiskVerdict {
  state: RiskState;
  /** New positions allowed (state safe and a free slot). */
  canOpen: boolean;
  /** Caller must persist killLatched = true. */
  latchKill: boolean;
  drawdownPct: number;
  dayLossPct: number;
  reasons: string[];
}

/** Pure: decides the risk state from account figures. Code owns this; no model input. */
export function assessRisk(a: AccountSnapshot, cfg: RiskConfig): RiskVerdict {
  const reasons: string[] = [];
  const finite = [a.equity, a.peakEquity, a.dayStartEquity].every((x) => Number.isFinite(x) && x > 0);
  if (!finite) {
    return { state: "kill", canOpen: false, latchKill: true, drawdownPct: NaN, dayLossPct: NaN, reasons: ["invalid equity figures"] };
  }
  const peak = Math.max(a.peakEquity, a.equity);
  const drawdownPct = ((peak - a.equity) / peak) * 100;
  const dayLossPct = Math.max(0, ((a.dayStartEquity - a.equity) / a.dayStartEquity) * 100);

  let state: RiskState = "safe";
  if (a.killLatched) {
    state = "kill";
    reasons.push("kill switch latched; operator must reset");
  } else if (drawdownPct >= cfg.maxDrawdownPct) {
    state = "kill";
    reasons.push(`drawdown ${drawdownPct.toFixed(2)}% >= ${cfg.maxDrawdownPct}%`);
  } else if (dayLossPct >= cfg.dailyLossPct) {
    state = "halt";
    reasons.push(`daily loss ${dayLossPct.toFixed(2)}% >= ${cfg.dailyLossPct}%`);
  } else {
    const usage = Math.max(drawdownPct / cfg.maxDrawdownPct, dayLossPct / cfg.dailyLossPct);
    // small epsilon so 70.0% of the limit counts as reaching it despite float error
    if (usage >= cfg.reduceFrac - 1e-9) {
      state = "reduce";
      reasons.push(`risk usage ${(usage * 100).toFixed(0)}% >= ${cfg.reduceFrac * 100}%`);
    } else if (usage >= cfg.nearLimitFrac - 1e-9) {
      state = "near_limit";
      reasons.push(`risk usage ${(usage * 100).toFixed(0)}% >= ${cfg.nearLimitFrac * 100}%`);
    }
  }
  const slotFree = a.openPositions < cfg.maxPositions;
  if (!slotFree) reasons.push(`positions ${a.openPositions}/${cfg.maxPositions}`);
  return {
    state,
    canOpen: state === "safe" && slotFree,
    latchKill: state === "kill" && !a.killLatched,
    drawdownPct,
    dayLossPct,
    reasons,
  };
}
