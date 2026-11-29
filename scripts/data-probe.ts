/**
 * Gate 2 probe: hits every free data source the agent depends on and checks
 * the response has the shape ARCHITECTURE.md §1 assumes. No keys needed.
 * Run: npm run probe
 */
import { z } from "zod";

type Check = { name: string; url: string; schema: z.ZodType; summary: (d: any) => string };

const num = z.union([z.number(), z.string().regex(/^-?\d+(\.\d+)?(e-?\d+)?$/i)]);
const FAPI = "https://fapi.binance.com";

const checks: Check[] = [
  {
    name: "Binance klines 15m",
    url: `${FAPI}/fapi/v1/klines?symbol=BTCUSDT&interval=15m&limit=1500`,
    schema: z.array(z.array(z.union([z.number(), z.string()])).min(11)).min(1000),
    summary: (d) => `${d.length} candles, last close ${d.at(-1)[4]} @ ${new Date(d.at(-1)[6] + 1).toISOString()}`,
  },
  {
    name: "Binance funding history",
    url: `${FAPI}/fapi/v1/fundingRate?symbol=BTCUSDT&limit=1000`,
    schema: z.array(z.object({ fundingRate: num, fundingTime: z.number() })).min(100),
    summary: (d) =>
      `${d.length} rows since ${new Date(d[0].fundingTime).toISOString().slice(0, 10)}, last ${d.at(-1).fundingRate}`,
  },
  {
    name: "Binance open interest hist",
    url: `https://fapi.binance.com/futures/data/openInterestHist?symbol=BTCUSDT&period=15m&limit=500`,
    schema: z.array(z.object({ sumOpenInterest: num, timestamp: z.number() })).min(1),
    summary: (d) =>
      `${d.length} rows since ${new Date(d[0].timestamp).toISOString().slice(0, 10)}`,
  },
  {
    name: "Binance perps universe",
    url: `${FAPI}/fapi/v1/exchangeInfo`,
    schema: z.object({ symbols: z.array(z.object({ symbol: z.string(), contractType: z.string() })).min(100) }),
    summary: (d) =>
      `${d.symbols.filter((s: any) => s.contractType === "PERPETUAL" && s.symbol.endsWith("USDT")).length} USDT perps`,
  },
  {
    name: "Binance Demo Trading host",
    url: "https://demo-fapi.binance.com/fapi/v1/time",
    schema: z.object({ serverTime: z.number() }),
    summary: (d) => `serverTime ${new Date(d.serverTime).toISOString()}`,
  },
  {
    name: "CoinGecko global",
    url: "https://api.coingecko.com/api/v3/global",
    schema: z.object({
      data: z.object({
        total_market_cap: z.object({ usd: z.number() }),
        market_cap_percentage: z.object({ btc: z.number(), eth: z.number() }),
      }),
    }),
    summary: (d) =>
      `total mcap $${(d.data.total_market_cap.usd / 1e12).toFixed(2)}T, BTC dom ${d.data.market_cap_percentage.btc.toFixed(1)}%`,
  },
  {
    name: "CoinGecko categories",
    url: "https://api.coingecko.com/api/v3/coins/categories",
    schema: z.array(z.object({ id: z.string(), market_cap: z.number().nullable() })).min(20),
    summary: (d) => `${d.length} categories`,
  },
  {
    name: "DefiLlama stablecoin supply",
    url: "https://stablecoins.llama.fi/stablecoincharts/all",
    schema: z
      .array(z.object({ date: num, totalCirculating: z.object({ peggedUSD: z.number() }) }))
      .min(100),
    summary: (d) =>
      `${d.length} days, latest $${(d.at(-1).totalCirculating.peggedUSD / 1e9).toFixed(1)}B`,
  },
  {
    name: "DefiLlama protocols (TVL)",
    url: "https://api.llama.fi/protocols",
    schema: z.array(z.object({ slug: z.string(), tvl: z.number().nullable().optional() })).min(500),
    summary: (d) => `${d.length} protocols`,
  },
  {
    name: "DefiLlama fees (one protocol)",
    url: "https://api.llama.fi/summary/fees/aave?dataType=dailyFees",
    schema: z.object({ total24h: z.number().nullable(), totalDataChart: z.array(z.any()).min(30) }),
    summary: (d) => `aave fees 24h $${Math.round(d.total24h ?? 0).toLocaleString("en-US")}, ${d.totalDataChart.length} days`,
  },
];

let failed = 0;
for (const c of checks) {
  const t0 = performance.now();
  try {
    const res = await fetch(c.url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
    const ms = Math.round(performance.now() - t0);
    if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 120)}`);
    const data = await res.json();
    const parsed = c.schema.safeParse(data);
    if (!parsed.success) throw new Error(`shape mismatch: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}`);
    console.log(`OK    ${c.name.padEnd(30)} ${String(ms).padStart(5)}ms  ${c.summary(data)}`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${c.name.padEnd(30)} ${(e as Error).message}`);
  }
}
console.log(failed === 0 ? `\nAll ${checks.length} free sources OK.` : `\n${failed} of ${checks.length} failed.`);
process.exit(failed === 0 ? 0 : 1);
