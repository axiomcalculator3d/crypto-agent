import { describe, expect, it } from "vitest";
import { assetTrend, classifyMarket, type MarketInputs } from "../src/research/regime.ts";
import { buildThesis, type Candidate, scoreCandidates } from "../src/research/screener.ts";

const daily = (fn: (i: number) => number, n = 400) => Array.from({ length: n }, (_, i) => ({ t: i * 86_400_000, c: fn(i) }));

const market = (btcFn: (i: number) => number): MarketInputs => ({
  btc: assetTrend(daily(btcFn)),
  eth: assetTrend(daily(btcFn)),
  btcDominancePct: 58,
  totalMcapUsd: 2e12,
  stablecoinSupplyUsd: 2.8e11,
  stablecoinChange7dPct: 0.5,
  stablecoinChange30dPct: 2,
  fundingAvg7dPct: { btc: 0.01, eth: 0.01 },
  oiChange30dPct: { btc: 5, eth: 5 },
});

describe("market regime", () => {
  it("steady uptrend is trending and bullish", () => {
    const r = classifyMarket(market((i) => 100 * 1.004 ** i * (1 + 0.01 * Math.sin(i))));
    expect(r.regime).toBe("trending");
    expect(r.bias).toBe("bullish");
  });

  it("flat chop is mean reverting", () => {
    expect(classifyMarket(market((i) => 100 * (1 + 0.02 * Math.sin(i)))).regime).toBe("mean_reverting");
  });

  it("violent crash after calm is crisis", () => {
    const r = classifyMarket(market((i) => (i < 393 ? 100 * (1 + 0.005 * Math.sin(i)) : 100 * 0.93 ** (i - 392))));
    expect(r.regime).toBe("crisis");
  });
});

const cand = (o: Partial<Candidate>): Candidate => ({
  symbol: "XUSDT", base: "X", name: "X", geckoId: "x", quoteVolume24h: 5e7, fundingRate8h: 0.0001,
  mcap: 1e9, fdv: 1e9, circulating: 1, totalSupply: 1, maxSupply: 1, ret30dPct: 0, ret7dPct: 0,
  tvl: 1e9, tvlChange7dPct: 0, fees30d: 1e7, feesPrev30d: 1e7, revenue30d: 5e6, holdersRevenue30d: 1e6,
  category: "Dexs", llamaGroup: "x", ...o,
});

describe("screener", () => {
  it("ranks cheap, accruing, low-dilution, growing protocols first", () => {
    const s = scoreCandidates([
      cand({ symbol: "GOODUSDT", revenue30d: 2e7, holdersRevenue30d: 1e7, feesPrev30d: 5e6, ret30dPct: -20 }),
      cand({ symbol: "DILUTEDUSDT", fdv: 5e9, holdersRevenue30d: 0 }),
      cand({ symbol: "PRICEYUSDT", revenue30d: 1e5 }),
      cand({ symbol: "NOREVUSDT", revenue30d: null }),
    ]);
    expect(s.map((x) => x.symbol)).toEqual(["GOODUSDT", "PRICEYUSDT", "DILUTEDUSDT"]);
    expect(s[0]!.strengths.join(" ")).toContain("desconexão");
    expect(s.at(-1)!.weaknesses.join(" ")).toContain("unlocks");
  });

  it("every thesis has a bear case, invalidation and manual items", () => {
    const t = buildThesis(scoreCandidates([cand({})])[0]!);
    expect(t.bearCase.length).toBeGreaterThan(1);
    expect(t.invalidation.length).toBeGreaterThan(1);
    expect(t.pendingManual.length).toBe(4);
    expect(t.catalysts.confirmed).toEqual([]);
  });
});
