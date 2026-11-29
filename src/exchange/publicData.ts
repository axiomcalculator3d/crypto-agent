import { FAPI, fetchFunding, fetchKlines } from "../data/binance.ts";
import { CANDLE_MS } from "../types.ts";
import type { MarketRules } from "./Exchange.ts";
import type { MarketData } from "./paperSim.ts";

/** Keyless Binance USD-M market data for paper-sim. */
export function publicMarketData(now: () => number = Date.now): MarketData {
  let rulesCache: Map<string, MarketRules> | null = null;
  return {
    closedCandles: (symbol, limit) => fetchKlines(symbol, now() - (limit + 2) * CANDLE_MS, now(), undefined, now()),
    funding: (symbol, since) => fetchFunding(symbol, since, now()),
    async price(symbol) {
      const r = await fetch(`${FAPI}/fapi/v1/ticker/price?symbol=${symbol}`, { signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`price HTTP ${r.status}`);
      return Number(((await r.json()) as { price: string }).price);
    },
    async rules(symbol) {
      if (!rulesCache) {
        const r = await fetch(`${FAPI}/fapi/v1/exchangeInfo`, { signal: AbortSignal.timeout(20_000) });
        const info = (await r.json()) as { symbols: { symbol: string; filters: Record<string, string>[] }[] };
        rulesCache = new Map(
          info.symbols.map((s) => {
            const f = (t: string) => s.filters.find((x) => x.filterType === t) ?? {};
            return [s.symbol, {
              step: Number(f("MARKET_LOT_SIZE").stepSize ?? f("LOT_SIZE").stepSize ?? 0.001),
              minQty: Number(f("MARKET_LOT_SIZE").minQty ?? f("LOT_SIZE").minQty ?? 0),
              minNotional: Number(f("MIN_NOTIONAL").notional ?? 5),
              tick: Number(f("PRICE_FILTER").tickSize ?? 0.01),
            }];
          }),
        );
      }
      const r = rulesCache.get(symbol);
      if (!r) throw new Error(`no rules for ${symbol}`);
      return r;
    },
  };
}
