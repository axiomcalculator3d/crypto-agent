import { describe, expect, it } from "vitest";
import { CORE_SYMBOLS, mergeWatchlist, readWatchlist, tradableSymbols } from "../src/research/watchlist.ts";

describe("watchlist", () => {
  const empty = readWatchlist("does/not/exist.json");

  it("defaults to the core majors, none approved for live", () => {
    expect(empty.entries.map((e) => e.symbol)).toEqual(CORE_SYMBOLS);
    expect(empty.entries.every((e) => !e.approvedForLive)).toBe(true);
  });

  it("keeps operator approvals across regenerations and drops stale finalists", () => {
    const w1 = mergeWatchlist(empty, [{ symbol: "AAVEUSDT", note: "a" }, { symbol: "UNIUSDT", note: "u" }]);
    w1.entries.find((e) => e.symbol === "AAVEUSDT")!.approvedForLive = true;
    w1.entries.find((e) => e.symbol === "BTCUSDT")!.approvedForLive = true;
    const w2 = mergeWatchlist(w1, [{ symbol: "AAVEUSDT", note: "a2" }]);
    expect(w2.entries.find((e) => e.symbol === "AAVEUSDT")!.approvedForLive).toBe(true);
    expect(w2.entries.find((e) => e.symbol === "BTCUSDT")!.approvedForLive).toBe(true);
    expect(w2.entries.some((e) => e.symbol === "UNIUSDT")).toBe(false);
  });

  it("live trades only approved symbols; paper trades all", () => {
    const w = mergeWatchlist(empty, [{ symbol: "AAVEUSDT", note: "a" }]);
    w.entries[0]!.approvedForLive = true;
    expect(tradableSymbols(w, "live")).toEqual(["BTCUSDT"]);
    expect(tradableSymbols(w, "paper-sim")).toHaveLength(CORE_SYMBOLS.length + 1);
  });
});
