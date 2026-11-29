import { describe, expect, it } from "vitest";
import { fetchFunding, fetchKlines } from "../src/data/binance.ts";
import { CANDLE_MS } from "../src/types.ts";

const T0 = 1_700_000_100_000 - (1_700_000_100_000 % CANDLE_MS);

/** Fake Binance: serves klines from a fixed range, at most `limit` per call, honoring startTime/endTime. */
function fakeKlines(total: number) {
  const calls: string[] = [];
  const f = async (url: string) => {
    calls.push(url);
    const q = new URL(url).searchParams;
    const start = Number(q.get("startTime"));
    const end = Number(q.get("endTime"));
    const limit = Math.min(Number(q.get("limit")), 1000); // smaller than requested, to force paging
    const rows: unknown[][] = [];
    for (let i = 0; i < total && rows.length < limit; i++) {
      const t = T0 + i * CANDLE_MS;
      if (t >= start && t <= end) rows.push([t, "1", "2", "0.5", String(1 + i), "10"]);
    }
    return { ok: true, status: 200, json: async () => rows, text: async () => "" };
  };
  return { f, calls };
}

describe("binance data", () => {
  it("pages klines without gaps or duplicates", async () => {
    const { f, calls } = fakeKlines(3500);
    const now = T0 + 4000 * CANDLE_MS;
    const cs = await fetchKlines("BTCUSDT", T0, T0 + 3500 * CANDLE_MS, f, now);
    expect(cs.length).toBe(3500);
    expect(calls.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < cs.length; i++) expect(cs[i]!.t - cs[i - 1]!.t).toBe(CANDLE_MS);
  });

  it("drops the candle that is still open", async () => {
    const { f } = fakeKlines(10);
    const now = T0 + 9 * CANDLE_MS + 60_000; // candle 9 opened 1 min ago
    const cs = await fetchKlines("BTCUSDT", T0, now, f, now);
    expect(cs.length).toBe(9);
    expect(cs.at(-1)!.t).toBe(T0 + 8 * CANDLE_MS);
  });

  it("pages funding", async () => {
    const eight = 8 * 3600_000;
    const f = async (url: string) => {
      const q = new URL(url).searchParams;
      const start = Number(q.get("startTime"));
      const rows = Array.from({ length: 2500 }, (_, i) => ({ fundingTime: T0 + i * eight, fundingRate: "0.0001" }))
        .filter((r) => r.fundingTime >= start)
        .slice(0, 1000);
      return { ok: true, status: 200, json: async () => rows, text: async () => "" };
    };
    const fs = await fetchFunding("BTCUSDT", T0, T0 + 2500 * eight, f);
    expect(fs.length).toBe(2500);
    expect(new Set(fs.map((p) => p.t)).size).toBe(2500);
  });
});
