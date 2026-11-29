import type { StrategyConfig } from "../config.ts";
import type { Verdict } from "../reflex/types.ts";
import type { RiskState } from "../risk/riskLayer.ts";
import type { Side } from "../types.ts";

export interface GateInput {
  verdict: Verdict;
  risk: { state: RiskState; canOpen: boolean };
  position: { side: Side; barsHeld: number } | null;
  inWatchlist: boolean;
}

export type Decision =
  | { action: "enter"; side: Side; pWin: number }
  | { action: "exit"; reason: string }
  | { action: "hold"; reasons: string[] };

/** Reasons a fresh entry on `side` would be blocked by the model-side conditions. */
function signalBlockers(v: Verdict, cfg: StrategyConfig): string[] {
  const r: string[] = [];
  const side = v.direction.choice;
  if (side === "neutral") r.push("direction neutral");
  if (!(v.direction.confidence > cfg.minDirectionConfidence))
    r.push(`direction confidence ${v.direction.confidence.toFixed(3)} <= ${cfg.minDirectionConfidence}`);
  if (side !== "neutral" && !(v.setupQuality[side] >= cfg.minSetupQuality))
    r.push(`setup quality ${v.setupQuality[side].toFixed(2)} < ${cfg.minSetupQuality}`);
  if (v.toxicFlow.value) r.push(`toxic flow p=${v.toxicFlow.p.toFixed(2)}`);
  if (v.regime.choice === "crisis") r.push("regime crisis");
  return r;
}

/** Pure decision for one asset on one candle. Code owns every threshold. */
export function decide(x: GateInput, cfg: StrategyConfig): Decision {
  const v = x.verdict;
  if (x.position) {
    const p = x.position;
    if (x.risk.state === "kill") return { action: "exit", reason: "risk kill" };
    if (x.risk.state === "reduce") return { action: "exit", reason: "risk reduce" };
    if (v.regime.choice === "crisis") return { action: "exit", reason: "regime crisis" };
    if (p.barsHeld >= cfg.horizon) return { action: "exit", reason: `time stop (${p.barsHeld} bars)` };
    const opposite = p.side === "long" ? "short" : "long";
    if (v.direction.choice === opposite && signalBlockers(v, cfg).length === 0)
      return { action: "exit", reason: `opposite signal (${opposite})` };
    return { action: "hold", reasons: ["position open"] };
  }

  const reasons = signalBlockers(v, cfg);
  if (x.risk.state !== "safe") reasons.push(`risk ${x.risk.state}`);
  else if (!x.risk.canOpen) reasons.push("no free position slot");
  if (!x.inWatchlist) reasons.push("not in approved watchlist");
  if (reasons.length > 0) return { action: "hold", reasons };
  const side = v.direction.choice as Side;
  return { action: "enter", side, pWin: v.direction.probabilities[side] };
}
