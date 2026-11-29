/** Free, keyless data sources for the research layer. Thin wrappers; logic lives in regime.ts/screener.ts. */
import { FAPI, fetchTickers } from "../data/binance.ts";
import type { DailyCandle } from "./regime.ts";

async function getJson<T>(url: string, tries = 3): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
      if (r.ok) return (await r.json()) as T;
      last = new Error(`HTTP ${r.status} ${url}`);
      if (r.status !== 429 && r.status < 500) break;
      await new Promise((res) => setTimeout(res, r.status === 429 ? 20_000 : 1000 * 2 ** i));
    } catch (e) {
      last = e;
      await new Promise((res) => setTimeout(res, 1000 * 2 ** i));
    }
  }
  throw last;
}

export async function binanceDaily(symbol: string, days = 400): Promise<DailyCandle[]> {
  const rows = await getJson<unknown[][]>(`${FAPI}/fapi/v1/klines?symbol=${symbol}&interval=1d&limit=${Math.min(days, 1500)}`);
  const now = Date.now();
  return rows.filter((r) => Number(r[6]) < now).map((r) => ({ t: Number(r[0]), c: Number(r[4]) }));
}

export async function binanceFundingAvg7d(symbol: string): Promise<number> {
  const rows = await getJson<{ fundingRate: string }[]>(`${FAPI}/fapi/v1/fundingRate?symbol=${symbol}&limit=21`);
  return (rows.reduce((s, r) => s + Number(r.fundingRate), 0) / (rows.length || 1)) * 100;
}

export async function binanceOiChange30d(symbol: string): Promise<number | null> {
  try {
    const rows = await getJson<{ sumOpenInterestValue: string }[]>(
      `https://fapi.binance.com/futures/data/openInterestHist?symbol=${symbol}&period=1d&limit=30`,
    );
    if (rows.length < 2) return null;
    return (Number(rows.at(-1)!.sumOpenInterestValue) / Number(rows[0]!.sumOpenInterestValue) - 1) * 100;
  } catch {
    return null;
  }
}

export interface PerpInfo {
  symbol: string;
  base: string;
  quoteVolume: number;
  fundingRate8h: number;
}

export async function binancePerps(minQuoteVolume: number): Promise<PerpInfo[]> {
  const info = await getJson<{ symbols: { symbol: string; baseAsset: string; quoteAsset: string; contractType: string; status: string }[] }>(
    `${FAPI}/fapi/v1/exchangeInfo`,
  );
  const prem = await getJson<{ symbol: string; lastFundingRate: string }[]>(`${FAPI}/fapi/v1/premiumIndex`);
  const funding = new Map(prem.map((p) => [p.symbol, Number(p.lastFundingRate)]));
  const vol = new Map((await fetchTickers()).map((t) => [t.symbol, t.quoteVolume]));
  return info.symbols
    .filter((s) => s.contractType === "PERPETUAL" && s.quoteAsset === "USDT" && s.status === "TRADING")
    .map((s) => ({
      symbol: s.symbol,
      // 1000PEPE -> PEPE etc.
      base: s.baseAsset.replace(/^1000+/, "").replace(/^1M/, ""),
      quoteVolume: vol.get(s.symbol) ?? 0,
      fundingRate8h: funding.get(s.symbol) ?? 0,
    }))
    .filter((p) => p.quoteVolume >= minQuoteVolume);
}

export interface GeckoGlobal {
  totalMcapUsd: number;
  btcDominancePct: number;
}

export async function geckoGlobal(): Promise<GeckoGlobal> {
  const g = await getJson<{ data: { total_market_cap: { usd: number }; market_cap_percentage: { btc: number } } }>(
    "https://api.coingecko.com/api/v3/global",
  );
  return { totalMcapUsd: g.data.total_market_cap.usd, btcDominancePct: g.data.market_cap_percentage.btc };
}

export interface GeckoMarket {
  id: string;
  symbol: string;
  name: string;
  market_cap: number | null;
  fully_diluted_valuation: number | null;
  circulating_supply: number | null;
  total_supply: number | null;
  max_supply: number | null;
  price_change_percentage_30d_in_currency: number | null;
  price_change_percentage_7d_in_currency: number | null;
}

export async function geckoMarkets(pages = 2): Promise<GeckoMarket[]> {
  const out: GeckoMarket[] = [];
  for (let p = 1; p <= pages; p++) {
    out.push(
      ...(await getJson<GeckoMarket[]>(
        `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=${p}&price_change_percentage=7d,30d`,
      )),
    );
  }
  return out;
}

export interface GeckoCategory {
  name: string;
  market_cap: number | null;
  market_cap_change_24h: number | null;
}

export const geckoCategories = () => getJson<GeckoCategory[]>("https://api.coingecko.com/api/v3/coins/categories");

export async function stablecoinSupply(): Promise<{ now: number; change7dPct: number; change30dPct: number }> {
  const rows = await getJson<{ date: string; totalCirculating: { peggedUSD: number } }[]>("https://stablecoins.llama.fi/stablecoincharts/all");
  const v = (k: number) => rows.at(-1 - k)!.totalCirculating.peggedUSD;
  return { now: v(0), change7dPct: (v(0) / v(7) - 1) * 100, change30dPct: (v(0) / v(30) - 1) * 100 };
}

export interface LlamaProtocol {
  name: string;
  slug: string;
  symbol: string | null;
  gecko_id: string | null;
  category: string | null;
  tvl: number | null;
  change_7d: number | null;
  parentProtocolSlug?: string | null;
  parentProtocol?: string | null;
}

export const llamaProtocols = () => getJson<LlamaProtocol[]>("https://api.llama.fi/protocols");

export interface LlamaFeeRow {
  slug: string;
  parentProtocol?: string | null;
  total30d: number | null;
  total60dto30d: number | null;
}

export async function llamaFees(dataType: "dailyFees" | "dailyRevenue" | "dailyHoldersRevenue"): Promise<LlamaFeeRow[]> {
  const r = await getJson<{ protocols: LlamaFeeRow[] }>(
    `https://api.llama.fi/overview/fees?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true&dataType=${dataType}`,
  );
  return r.protocols;
}
