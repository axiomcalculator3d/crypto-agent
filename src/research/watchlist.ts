import { existsSync, readFileSync, writeFileSync } from "node:fs";

export interface WatchEntry {
  symbol: string;
  /** core = backtested majors; research = screener finalist. */
  source: "core" | "research";
  /** Only the operator sets this. Live mode trades only approved entries. */
  approvedForLive: boolean;
  note: string;
}

export interface Watchlist {
  generatedAt: string;
  entries: WatchEntry[];
}

export const WATCHLIST_PATH = "research/watchlist.json";
export const CORE_SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT", "ADAUSDT", "LINKUSDT"];

export function readWatchlist(path = WATCHLIST_PATH): Watchlist {
  if (!existsSync(path)) {
    return {
      generatedAt: new Date(0).toISOString(),
      entries: CORE_SYMBOLS.map((symbol) => ({ symbol, source: "core", approvedForLive: false, note: "backtested major" })),
    };
  }
  return JSON.parse(readFileSync(path, "utf8")) as Watchlist;
}

/** Merge new research finalists, keeping the operator's approvals. Dropped finalists lose their approval. */
export function mergeWatchlist(prev: Watchlist, finalists: { symbol: string; note: string }[], now = new Date()): Watchlist {
  const approved = new Map(prev.entries.map((e) => [e.symbol, e.approvedForLive]));
  const entries: WatchEntry[] = CORE_SYMBOLS.map((symbol) => ({
    symbol,
    source: "core",
    approvedForLive: approved.get(symbol) ?? false,
    note: "backtested major",
  }));
  for (const f of finalists) {
    if (entries.some((e) => e.symbol === f.symbol)) continue;
    entries.push({ symbol: f.symbol, source: "research", approvedForLive: approved.get(f.symbol) ?? false, note: f.note });
  }
  return { generatedAt: now.toISOString(), entries };
}

export function writeWatchlist(w: Watchlist, path = WATCHLIST_PATH): void {
  writeFileSync(path, JSON.stringify(w, null, 2) + "\n");
}

/** Symbols the loop may trade in a given mode. */
export function tradableSymbols(w: Watchlist, mode: "paper-sim" | "demo" | "live"): string[] {
  return w.entries.filter((e) => mode !== "live" || e.approvedForLive).map((e) => e.symbol);
}
