import type { Direction, Regime, Side } from "../types.ts";

/** Typed judgment of one asset on one candle. Same shape as the Jev schema in SPEC §5. */
export interface Verdict {
  regime: { choice: Regime; probabilities: Record<Regime, number> };
  direction: {
    choice: Direction;
    /** Calibrated: P(long TP first), P(short TP first), P(neither). Sum to 1. */
    probabilities: Record<Direction, number>;
    /** (p_max - 1/3) / (2/3), the Jev-style confidence. */
    confidence: number;
  };
  toxicFlow: { p: number; value: boolean };
  /** 0..3 per side. */
  setupQuality: Record<Side, number>;
}
