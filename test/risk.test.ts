import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { assessRisk } from "../src/risk/riskLayer.ts";

const cfg = loadConfig().risk; // dailyLoss 3%, maxDD 10%, near 0.7, reduce 0.9
const base = { equity: 10_000, peakEquity: 10_000, dayStartEquity: 10_000, openPositions: 0, killLatched: false };

describe("risk layer", () => {
  it.each([
    ["fresh account", {}, "safe"],
    ["daily loss at 69% of limit", { equity: 9_793.1 }, "safe"],
    ["daily loss at 70% of limit", { equity: 9_790 }, "near_limit"],
    ["daily loss at 90% of limit", { equity: 9_730 }, "reduce"],
    ["daily loss limit hit", { equity: 9_700 }, "halt"],
    ["drawdown at 70% (day flat)", { equity: 9_300, dayStartEquity: 9_300 }, "near_limit"],
    ["drawdown at 90% (day flat)", { equity: 9_100, dayStartEquity: 9_100 }, "reduce"],
    ["drawdown limit hit", { equity: 9_000, dayStartEquity: 9_000 }, "kill"],
    ["kill latched even after recovery", { killLatched: true }, "kill"],
    ["daily gain is safe", { equity: 10_500, peakEquity: 10_500 }, "safe"],
  ] as const)("%s -> %s", (_n, over, state) => {
    expect(assessRisk({ ...base, ...over }, cfg).state).toBe(state);
  });

  it("full position slots block new entries but are not a reason to reduce", () => {
    const r = assessRisk({ ...base, openPositions: 3 }, cfg);
    expect(r.state).toBe("safe");
    expect(r.canOpen).toBe(false);
    expect(assessRisk(base, cfg).canOpen).toBe(true);
  });

  it("only safe allows new positions", () => {
    expect(assessRisk({ ...base, equity: 9_790 }, cfg).canOpen).toBe(false);
  });

  it("kill sets the latch flag; non-finite equity is treated as kill", () => {
    expect(assessRisk({ ...base, equity: 9_000, dayStartEquity: 9_000 }, cfg).latchKill).toBe(true);
    expect(assessRisk({ ...base, equity: NaN }, cfg).state).toBe("kill");
  });
});
