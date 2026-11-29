import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { kellyFraction, positionSize } from "../src/decision/sizing.ts";

const cfg = loadConfig();
const base = {
  equity: 10_000,
  entry: 100,
  stop: 98, // 2 per unit at risk
  pWin: 0.5,
  rr: 2,
  calibrated: true,
  step: 0.001,
  minQty: 0.001,
  minNotional: 5,
};

describe("kelly", () => {
  it("f* = p - (1-p)/b", () => {
    expect(kellyFraction(0.5, 2)).toBeCloseTo(0.25);
    expect(kellyFraction(1 / 3, 2)).toBeCloseTo(0);
    expect(kellyFraction(0.2, 2)).toBeLessThan(0);
  });
});

describe("position size", () => {
  it("quarter Kelly capped at 1% risk", () => {
    // f* = 0.25 -> quarter = 6.25% -> capped at 1% -> risk $100 -> 50 units
    const s = positionSize(base, cfg);
    expect(s.riskPct).toBe(1);
    expect(s.qty).toBeCloseTo(50, 6);
  });

  it("uses quarter Kelly when below the cap", () => {
    // p=0.35 -> f* = 0.35 - 0.65/2 = 0.025 -> quarter = 0.625%
    const s = positionSize({ ...base, pWin: 0.35 }, cfg);
    expect(s.riskPct).toBeCloseTo(0.625);
    expect(s.qty).toBeCloseTo(31.25, 3);
  });

  it("no trade when Kelly is not positive", () => {
    expect(positionSize({ ...base, pWin: 0.3 }, cfg)).toMatchObject({ qty: 0, reason: "kelly <= 0" });
  });

  it("fixed minimum risk before calibration, but still refuses negative Kelly", () => {
    expect(positionSize({ ...base, calibrated: false }, cfg).riskPct).toBe(0.25);
    expect(positionSize({ ...base, calibrated: false, pWin: 0.3 }, cfg).qty).toBe(0);
  });

  it("caps notional at max leverage", () => {
    // stop very tight: risk 1% = $100 / 0.01 = 10,000 units = $1M notional -> cap 3x = $30k -> 300 units
    const s = positionSize({ ...base, stop: 99.99 }, cfg);
    expect(s.qty).toBeCloseTo(300, 6);
    expect(s.reason).toContain("leverage cap");
  });

  it("rounds down to the step and rejects below exchange minimums", () => {
    expect(positionSize({ ...base, step: 7 }, cfg).qty).toBe(49);
    expect(positionSize({ ...base, equity: 10, minNotional: 100 }, cfg)).toMatchObject({ qty: 0 });
  });

  it("rejects nonsense inputs", () => {
    expect(positionSize({ ...base, stop: 100 }, cfg).qty).toBe(0);
    expect(positionSize({ ...base, equity: -1 }, cfg).qty).toBe(0);
    expect(positionSize({ ...base, pWin: NaN }, cfg).qty).toBe(0);
  });
});
