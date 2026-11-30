/** Read-only Polymarket client: Data API v2 + CLOB public endpoints. No keys. */
import type { Level, TraderTrade } from "./engine.ts";

const DATA = "https://data-api.polymarket.com/v2";
const CLOB = "https://clob.polymarket.com";

async function getJson<T>(url: string, tries = 4): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
      if (r.ok) return (await r.json()) as T;
      last = new Error(`HTTP ${r.status} ${url.slice(0, 120)}`);
      if (r.status !== 429 && r.status < 500) break;
      const ra = Number(r.headers.get("retry-after"));
      await new Promise((res) => setTimeout(res, (Number.isFinite(ra) && ra > 0 ? ra : 2 ** i) * 1000));
    } catch (e) {
      last = e;
      await new Promise((res) => setTimeout(res, 1000 * 2 ** i));
    }
  }
  throw last;
}

interface RawTrade {
  proxy_wallet: string;
  side: "BUY" | "SELL";
  token_id: string;
  condition_id: string;
  size: number;
  price: number;
  timestamp: number;
  title: string;
  slug: string;
  outcome: string;
  transaction_hash: string;
}

const toTrade = (r: RawTrade): TraderTrade => ({
  id: `${r.transaction_hash}:${r.token_id}:${r.side}:${r.size}:${r.price}`,
  ts: r.timestamp,
  side: r.side,
  tokenId: r.token_id,
  conditionId: r.condition_id,
  size: Number(r.size),
  price: Number(r.price),
  title: r.title,
  outcome: r.outcome,
  slug: r.slug,
});

/** All of a wallet's trades in [start, end] (epoch s), oldest first. start=1 means full history. */
export async function walletTrades(wallet: string, start = 1, end = 0): Promise<TraderTrade[]> {
  const out: TraderTrade[] = [];
  let cursor: string | null = null;
  // taker_only=false: include fills where the wallet was the maker (limit orders), not only taker fills
  const base = `${DATA}/trades?user=${wallet}&taker_only=false&start=${start}${end ? `&end=${end}` : ""}`;
  do {
    const url: string = cursor ? `${base}&cursor=${encodeURIComponent(cursor)}` : `${base}&limit=1000`;
    const j = await getJson<{ data: RawTrade[] | null; pagination?: { next_cursor: string | null } }>(url);
    for (const r of j.data ?? []) out.push(toTrade(r));
    cursor = j.pagination?.next_cursor ?? null;
  } while (cursor);
  const seen = new Set<string>();
  return out.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true))).sort((a, b) => a.ts - b.ts);
}

export interface UserStats {
  trades: number;
  biggest_win: number;
  join_date: number;
  all_time_pnl: { realized_market_pnl: number; unrealized_pnl: number };
}

export async function userStats(wallet: string): Promise<UserStats | null> {
  return (await getJson<{ data: UserStats | null }>(`${DATA}/user-stats?user=${wallet}`)).data;
}

export interface OpenPosition {
  token_id: string;
  current_size: number;
  avg_price: number;
  current_price: number;
  current_value: number;
  title: string;
  outcome: string;
}

export async function walletPositions(wallet: string): Promise<OpenPosition[]> {
  const out: OpenPosition[] = [];
  let cursor: string | null = null;
  const base = `${DATA}/positions?user=${wallet}&status=OPEN`;
  do {
    const url: string = cursor ? `${base}&cursor=${encodeURIComponent(cursor)}` : `${base}&limit=500`;
    const j = await getJson<{ data: OpenPosition[] | null; pagination?: { next_cursor: string | null } }>(url);
    out.push(...(j.data ?? []));
    cursor = j.pagination?.next_cursor ?? null;
  } while (cursor);
  return out;
}

export interface TokenInfo {
  token_id: string;
  resolved: boolean;
  final_price: number | null;
  closed?: boolean;
}

export async function tokenInfo(tokenId: string): Promise<TokenInfo | null> {
  const j = await getJson<{ data: TokenInfo[] | null }>(`${DATA}/tokens?token_id=${tokenId}`);
  return j.data?.[0] ?? null;
}

/** When a market (condition) resolved and what each outcome token paid. */
export async function marketResolution(conditionId: string): Promise<{ resolvedAt: number | null; final: Record<string, number> }> {
  const r = await getJson<{ data: { status: string; last_update_timestamp: string }[] | null }>(`${DATA}/resolutions?condition=${conditionId}`);
  const row = (r.data ?? []).find((x) => x.status === "resolved");
  if (!row) return { resolvedAt: null, final: {} };
  const t = await getJson<{ data: TokenInfo[] | null }>(`${DATA}/tokens?condition=${conditionId}`);
  const final: Record<string, number> = {};
  for (const k of t.data ?? []) if (k.resolved && k.final_price != null) final[k.token_id] = Number(k.final_price);
  if (Object.keys(final).length === 0) return { resolvedAt: null, final: {} };
  return { resolvedAt: Number(row.last_update_timestamp), final };
}

/** First price at or after `at` (epoch s), from 1-minute history. Null if none. */
export async function priceAt(tokenId: string, at: number): Promise<number | null> {
  const j = await getJson<{ data: { timestamp: number; price: number }[] | null }>(
    `${DATA}/prices-history?token_id=${tokenId}&start=${at - 60}&end=${at + 600}&bucket_seconds=60`,
  );
  const pts = (j.data ?? []).filter((p) => p.timestamp >= at);
  return pts[0]?.price ?? (j.data ?? []).at(-1)?.price ?? null;
}

export interface Book {
  bids: Level[];
  asks: Level[];
}

export async function orderBook(tokenId: string): Promise<Book | null> {
  try {
    const j = await getJson<{ bids: { price: string; size: string }[]; asks: { price: string; size: string }[] }>(`${CLOB}/book?token_id=${tokenId}`, 2);
    const conv = (ls: { price: string; size: string }[]) => ls.map((l) => ({ price: Number(l.price), size: Number(l.size) }));
    return { bids: conv(j.bids ?? []), asks: conv(j.asks ?? []) };
  } catch {
    return null; // 404 = no order book (market closed)
  }
}

/** Run async jobs with a concurrency limit. */
export async function pool<T, R>(items: T[], n: number, fn: (t: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!, i);
      }
    }),
  );
  return out;
}
