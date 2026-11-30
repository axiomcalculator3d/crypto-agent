/** Loads everything a copy simulation needs for one wallet, with on-disk caches. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { TraderTrade } from "./engine.ts";
import { marketResolution, orderBook, pool, priceAt, userStats, type UserStats, walletTrades } from "./polymarket.ts";
import type { Resolution } from "./simulate.ts";

const DIR = "data/polymarket";
const readCache = <T>(f: string, d: T): T => (existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as T) : d);

export interface WalletData {
  wallet: string;
  stats: UserStats | null;
  trades: TraderTrade[];
  priceAfterDelay: (t: TraderTrade) => number | null;
  resolutions: Map<string, Resolution>;
  marks: Map<string, number>;
}

export async function loadWalletData(wallet: string, o: { start?: number; delaySec: number; log?: (m: string) => void }): Promise<WalletData> {
  const log = o.log ?? (() => {});
  mkdirSync(DIR, { recursive: true });
  const w = wallet.toLowerCase();
  const stats = await userStats(w).catch(() => null);
  const trades = await walletTrades(w, o.start ?? 1);
  log(`${w}: ${trades.length} trades`);

  // market price after the delay, one lookup per trade (cached forever: history does not change)
  const pFile = `${DIR}/prices-${w}.json`;
  const prices = readCache<Record<string, number | null>>(pFile, {});
  const key = (t: TraderTrade) => `${t.tokenId}:${t.ts + o.delaySec}`;
  const todo = trades.filter((t) => !(key(t) in prices));
  let n = 0;
  await pool(todo, 8, async (t) => {
    try {
      prices[key(t)] = await priceAt(t.tokenId, t.ts + o.delaySec);
    } catch {
      prices[key(t)] = null;
    }
    if (++n % 500 === 0) {
      log(`  preços ${n}/${todo.length}`);
      writeFileSync(pFile, JSON.stringify(prices));
    }
  });
  writeFileSync(pFile, JSON.stringify(prices));

  // resolution date and payouts per market (resolved ones cached forever, open ones re-checked)
  const rFile = `${DIR}/resolutions.json`;
  const rCache = readCache<Record<string, Resolution>>(rFile, {});
  const conds = [...new Set(trades.map((t) => t.conditionId))];
  const resolutions = new Map<string, Resolution>();
  await pool(conds, 8, async (c) => {
    let r = rCache[c];
    if (!r || r.resolvedAt == null) {
      r = await marketResolution(c).catch(() => ({ resolvedAt: null, final: {} }));
      if (r.resolvedAt != null) rCache[c] = r;
    }
    resolutions.set(c, r);
  });
  writeFileSync(rFile, JSON.stringify(rCache));
  log(`  ${conds.length} mercados, ${[...resolutions.values()].filter((r) => r.resolvedAt != null).length} resolvidos`);

  // best bid now for tokens of unresolved markets (to value what is still open)
  const openTokens = [...new Set(trades.filter((t) => resolutions.get(t.conditionId)?.resolvedAt == null).map((t) => t.tokenId))];
  const marks = new Map<string, number>();
  await pool(openTokens, 8, async (tok) => {
    const ob = await orderBook(tok);
    marks.set(tok, ob && ob.bids.length ? Math.max(...ob.bids.map((b) => b.price)) : 0);
  });

  return { wallet: w, stats, trades, priceAfterDelay: (t) => prices[key(t)] ?? null, resolutions, marks };
}
