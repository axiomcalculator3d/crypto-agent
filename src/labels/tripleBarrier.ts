import type { Candle, Direction, Side } from "../types.ts";

export interface BarrierOpts {
  slAtr: number;
  rr: number;
  horizon: number;
}

export interface BarrierResult {
  outcome: "tp" | "sl" | "time";
  exitIndex: number;
  exitPrice: number;
}

/**
 * Walk forward from entry at close[i]. A candle that touches both barriers
 * counts as the stop (we cannot know the intrabar order, so assume the worst).
 */
export function barrierOutcome(cs: Candle[], i: number, atr: number, side: Side, o: BarrierOpts): BarrierResult {
  const entry = cs[i]!.c;
  const d = o.slAtr * atr;
  const sl = side === "long" ? entry - d : entry + d;
  const tp = side === "long" ? entry + o.rr * d : entry - o.rr * d;
  const last = Math.min(cs.length - 1, i + o.horizon);
  for (let j = i + 1; j <= last; j++) {
    const k = cs[j]!;
    const hitSl = side === "long" ? k.l <= sl : k.h >= sl;
    const hitTp = side === "long" ? k.h >= tp : k.l <= tp;
    if (hitSl) return { outcome: "sl", exitIndex: j, exitPrice: sl };
    if (hitTp) return { outcome: "tp", exitIndex: j, exitPrice: tp };
  }
  return { outcome: "time", exitIndex: last, exitPrice: cs[last]!.c };
}

/** Label per candle: which side would have hit TP first, or neutral. Null without a full horizon. */
export function tripleBarrierLabels(cs: Candle[], atr: number[], o: BarrierOpts): (Direction | null)[] {
  return cs.map((_, i) => {
    const a = atr[i]!;
    if (!Number.isFinite(a) || a <= 0 || i + o.horizon >= cs.length) return null;
    if (barrierOutcome(cs, i, a, "long", o).outcome === "tp") return "long";
    if (barrierOutcome(cs, i, a, "short", o).outcome === "tp") return "short";
    return "neutral";
  });
}
