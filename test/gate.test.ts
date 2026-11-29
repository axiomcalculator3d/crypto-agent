import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { decide, type GateInput } from "../src/decision/gate.ts";
import type { Verdict } from "../src/reflex/types.ts";

const cfg = loadConfig().strategy;

const verdict = (over: Partial<Verdict> = {}): Verdict => ({
  regime: { choice: "trending", probabilities: { trending: 0.7, mean_reverting: 0.1, high_vol: 0.1, crisis: 0.1 } },
  direction: { choice: "long", probabilities: { long: 0.9, short: 0.04, neutral: 0.06 }, confidence: 0.85 },
  toxicFlow: { p: 0.1, value: false },
  setupQuality: { long: 2, short: 0 },
  ...over,
});

const input = (over: Partial<GateInput> = {}): GateInput => ({
  verdict: verdict(),
  risk: { state: "safe", canOpen: true },
  position: null,
  inWatchlist: true,
  ...over,
});

describe("gate: entries", () => {
  it("enters when every condition holds", () => {
    expect(decide(input(), cfg)).toEqual({ action: "enter", side: "long", pWin: 0.9 });
  });

  it.each<[string, Partial<GateInput>]>([
    ["setup quality < 2", { verdict: verdict({ setupQuality: { long: 1.9, short: 3 } }) }],
    ["confidence <= 0.80", { verdict: verdict({ direction: { choice: "long", probabilities: { long: 0.8666, short: 0.1, neutral: 0.0334 }, confidence: 0.7999 } }) }],
    ["direction neutral", { verdict: verdict({ direction: { choice: "neutral", probabilities: { long: 0.05, short: 0.05, neutral: 0.9 }, confidence: 0.85 } }) }],
    ["toxic flow", { verdict: verdict({ toxicFlow: { p: 0.6, value: true } }) }],
    ["crisis regime", { verdict: verdict({ regime: { choice: "crisis", probabilities: { trending: 0, mean_reverting: 0, high_vol: 0.2, crisis: 0.8 } } }) }],
    ["risk near_limit", { risk: { state: "near_limit", canOpen: false } }],
    ["risk safe but no free slot", { risk: { state: "safe", canOpen: false } }],
    ["not in watchlist", { inWatchlist: false }],
  ])("holds when %s", (_n, over) => {
    const d = decide(input(over), cfg);
    expect(d.action).toBe("hold");
    expect(d.action === "hold" && d.reasons.length).toBeGreaterThan(0);
  });

  it("uses setup quality of the chosen side", () => {
    const v = verdict({
      direction: { choice: "short", probabilities: { long: 0.04, short: 0.9, neutral: 0.06 }, confidence: 0.85 },
      setupQuality: { long: 3, short: 1 },
    });
    expect(decide(input({ verdict: v }), cfg).action).toBe("hold");
  });
});

describe("gate: exits", () => {
  const pos = { side: "long" as const, barsHeld: 3 };

  it.each<[string, Partial<GateInput>, string]>([
    ["kill switch", { risk: { state: "kill", canOpen: false } }, "risk kill"],
    ["risk reduce", { risk: { state: "reduce", canOpen: false } }, "risk reduce"],
    ["crisis", { verdict: verdict({ regime: { choice: "crisis", probabilities: { trending: 0, mean_reverting: 0, high_vol: 0, crisis: 1 } } }) }, "regime crisis"],
    ["time stop", { position: { side: "long", barsHeld: 32 } }, "time stop"],
    [
      "opposite signal passes the gate",
      {
        verdict: verdict({
          direction: { choice: "short", probabilities: { long: 0.04, short: 0.9, neutral: 0.06 }, confidence: 0.85 },
          setupQuality: { long: 0, short: 2 },
        }),
      },
      "opposite signal",
    ],
  ])("exits on %s", (_n, over, reason) => {
    const d = decide(input({ position: pos, ...over }), cfg);
    expect(d).toMatchObject({ action: "exit" });
    expect(d.action === "exit" && d.reason).toContain(reason);
  });

  it("exits a short on a qualifying long signal", () => {
    const d = decide(input({ position: { side: "short", barsHeld: 1 } }), cfg);
    expect(d).toEqual({ action: "exit", reason: "opposite signal (long)" });
  });

  it("holds an open position otherwise, even with a same-side signal", () => {
    expect(decide(input({ position: pos }), cfg).action).toBe("hold");
  });

  it("halt keeps existing positions (stops protect them) and blocks entries", () => {
    expect(decide(input({ position: pos, risk: { state: "halt", canOpen: false } }), cfg).action).toBe("hold");
    expect(decide(input({ risk: { state: "halt", canOpen: false } }), cfg).action).toBe("hold");
  });
});
