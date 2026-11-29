import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";

describe("config", () => {
  it("defaults match SPEC §6/§7", () => {
    const c = loadConfig();
    expect(c.risk).toMatchObject({
      riskPerTradePct: 1,
      maxLeverage: 3,
      maxPositions: 3,
      dailyLossPct: 3,
      maxDrawdownPct: 10,
      nearLimitFrac: 0.7,
      reduceFrac: 0.9,
      minRiskPct: 0.25,
    });
    expect(c.strategy).toMatchObject({
      timeframe: "15m",
      slAtr: 1.5,
      rr: 2,
      horizon: 32,
      minSetupQuality: 2,
      minDirectionConfidence: 0.8,
      toxicThreshold: 0.5,
      kellyFraction: 0.25,
      minOosSignals: 200,
      staleCandles: 2,
    });
  });

  it("accepts overrides and rejects invalid values", () => {
    expect(loadConfig({ risk: { maxLeverage: 2 } }).risk.maxLeverage).toBe(2);
    expect(() => loadConfig({ risk: { maxLeverage: 0 } })).toThrow();
    expect(() => loadConfig({ risk: { riskPerTradePct: 5 } })).toThrow();
    expect(() => loadConfig({ strategy: { kellyFraction: 1.5 } })).toThrow();
  });
});
