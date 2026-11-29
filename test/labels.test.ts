import { describe, expect, it } from "vitest";
import { barrierOutcome, tripleBarrierLabels } from "../src/labels/tripleBarrier.ts";
import type { Candle } from "../src/types.ts";

const c = (o: number, h: number, l: number, cl: number, t = 0): Candle => ({ t, o, h, l, c: cl, v: 1 });

describe("triple barrier", () => {
  // entry 100, ATR 1, sl 1.5 ATR -> long SL 98.5, long TP 103; short SL 101.5, short TP 97
  const opts = { slAtr: 1.5, rr: 2, horizon: 3 };

  it("long wins when TP is hit before SL", () => {
    const cs = [c(100, 100, 100, 100), c(100, 101, 99, 101), c(101, 103.5, 100.5, 103)];
    expect(barrierOutcome(cs, 0, 1, "long", opts)).toEqual({ outcome: "tp", exitIndex: 2, exitPrice: 103 });
    expect(tripleBarrierLabels(cs, [1, 1, 1], { ...opts, horizon: 2 })[0]).toBe("long");
  });

  it("a candle touching both SL and TP counts as the stop (worst case)", () => {
    const cs = [c(100, 100, 100, 100), c(100, 104, 98, 100)];
    expect(barrierOutcome(cs, 0, 1, "long", { ...opts, horizon: 1 }).outcome).toBe("sl");
    expect(barrierOutcome(cs, 0, 1, "short", { ...opts, horizon: 1 }).outcome).toBe("sl");
  });

  it("short wins on a drop", () => {
    const cs = [c(100, 100, 100, 100), c(100, 100.5, 96.5, 97)];
    expect(barrierOutcome(cs, 0, 1, "short", { ...opts, horizon: 1 })).toEqual({ outcome: "tp", exitIndex: 1, exitPrice: 97 });
  });

  it("neutral when neither side wins within the horizon; time exit at last close", () => {
    const cs = [c(100, 100, 100, 100), c(100, 101, 99, 100.5), c(100, 101, 99, 100.2), c(100, 101, 99, 99.9)];
    expect(tripleBarrierLabels(cs, [1, 1, 1, 1], opts)[0]).toBe("neutral");
    expect(barrierOutcome(cs, 0, 1, "long", opts)).toEqual({ outcome: "time", exitIndex: 3, exitPrice: 99.9 });
  });

  it("null when there is not enough future data or no ATR", () => {
    const cs = [c(100, 100, 100, 100), c(100, 101, 99, 100)];
    const labels = tripleBarrierLabels(cs, [1, 1], opts);
    expect(labels).toEqual([null, null]);
    expect(tripleBarrierLabels(cs, [NaN, 1], { ...opts, horizon: 1 })[0]).toBeNull();
  });
});
