/**
 * Research layer (the Brain's data pass): market regime, asymmetric-setup screener,
 * theses with bear cases. Writes research/regime.json, research/watchlist.json,
 * research/REPORT.md and research/manual.json (fields with no free API).
 * Run: npm run research
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { assetTrend, classifyMarket, type MarketInputs } from "../src/research/regime.ts";
import { buildThesis, type Candidate, scoreCandidates } from "../src/research/screener.ts";
import {
  binanceDaily, binanceFundingAvg7d, binanceOiChange30d, binancePerps, geckoCategories, geckoGlobal,
  geckoMarkets, llamaFees, llamaProtocols, stablecoinSupply,
} from "../src/research/sources.ts";
import { mergeWatchlist, readWatchlist, writeWatchlist } from "../src/research/watchlist.ts";

const MIN_PERP_VOLUME = 20e6;
const MAX_FINALISTS = 10;
const MIN_FINALISTS = 5;
const log = (m: string) => console.log(`[research] ${m}`);
mkdirSync("research", { recursive: true });

// ---------- regime ----------
const [btcD, ethD, glob, stable, fBtc, fEth, oiBtc, oiEth] = await Promise.all([
  binanceDaily("BTCUSDT"), binanceDaily("ETHUSDT"), geckoGlobal(), stablecoinSupply(),
  binanceFundingAvg7d("BTCUSDT"), binanceFundingAvg7d("ETHUSDT"), binanceOiChange30d("BTCUSDT"), binanceOiChange30d("ETHUSDT"),
]);
const inputs: MarketInputs = {
  btc: assetTrend(btcD),
  eth: assetTrend(ethD),
  btcDominancePct: glob.btcDominancePct,
  totalMcapUsd: glob.totalMcapUsd,
  stablecoinSupplyUsd: stable.now,
  stablecoinChange7dPct: stable.change7dPct,
  stablecoinChange30dPct: stable.change30dPct,
  fundingAvg7dPct: { btc: fBtc, eth: fEth },
  oiChange30dPct: { btc: oiBtc, eth: oiEth },
};
const regime = classifyMarket(inputs);
writeFileSync("research/regime.json", JSON.stringify({ generatedAt: new Date().toISOString(), ...regime, inputs }, null, 2) + "\n");
log(`regime ${regime.regime}, bias ${regime.bias}`);

const cats = (await geckoCategories())
  .filter((c) => (c.market_cap ?? 0) > 1e9 && c.market_cap_change_24h !== null)
  .sort((a, b) => b.market_cap_change_24h! - a.market_cap_change_24h!);

// ---------- screener ----------
const [perps, markets, protocols, fees, revenue, holders] = await Promise.all([
  binancePerps(MIN_PERP_VOLUME), geckoMarkets(2), llamaProtocols(),
  llamaFees("dailyFees"), llamaFees("dailyRevenue"), llamaFees("dailyHoldersRevenue"),
]);
log(`${perps.length} perps >= $${MIN_PERP_VOLUME / 1e6}M volume, ${markets.length} CoinGecko coins, ${protocols.length} DefiLlama protocols`);

// CoinGecko by symbol: list is sorted by market cap, so the first match is the largest coin with that ticker.
const geckoBySym = new Map<string, (typeof markets)[number]>();
for (const m of markets) if (!geckoBySym.has(m.symbol.toUpperCase())) geckoBySym.set(m.symbol.toUpperCase(), m);

// DefiLlama protocol families (parent + versions).
interface Group { key: string; name: string; symbol: string | null; geckoId: string | null; category: string | null; tvl: number; tvlPrev: number; slugs: Set<string> }
const groups = new Map<string, Group>();
for (const p of protocols) {
  const key = p.parentProtocolSlug ?? p.parentProtocol ?? p.slug;
  const g = groups.get(key) ?? { key, name: p.name.replace(/ V\d.*$/i, ""), symbol: null, geckoId: null, category: p.category, tvl: 0, tvlPrev: 0, slugs: new Set<string>() };
  if (p.symbol && p.symbol !== "-") g.symbol = p.symbol.toUpperCase();
  if (p.gecko_id) g.geckoId = p.gecko_id;
  const tvl = p.tvl ?? 0;
  g.tvl += tvl;
  g.tvlPrev += p.change_7d ? tvl / (1 + p.change_7d / 100) : tvl;
  g.slugs.add(p.slug);
  groups.set(key, g);
}
const groupBySym = new Map<string, Group>();
for (const g of groups.values()) {
  if (!g.symbol) continue;
  const prev = groupBySym.get(g.symbol);
  if (!prev || g.tvl > prev.tvl) groupBySym.set(g.symbol, g);
}
const sumBy = (rows: typeof fees, g: Group, field: "total30d" | "total60dto30d") =>
  rows.filter((r) => g.slugs.has(r.slug)).reduce((s, r) => s + (r[field] ?? 0), 0);

const candidates: Candidate[] = [];
for (const p of perps) {
  const gk = geckoBySym.get(p.base);
  const g = groupBySym.get(p.base);
  if (!gk || !g) continue;
  // when DefiLlama knows the CoinGecko id, require it to match (avoids ticker collisions)
  if (g.geckoId && g.geckoId !== gk.id) continue;
  const f30 = sumBy(fees, g, "total30d");
  candidates.push({
    symbol: p.symbol, base: p.base, name: gk.name, geckoId: gk.id, quoteVolume24h: p.quoteVolume, fundingRate8h: p.fundingRate8h,
    mcap: gk.market_cap, fdv: gk.fully_diluted_valuation, circulating: gk.circulating_supply, totalSupply: gk.total_supply,
    maxSupply: gk.max_supply, ret30dPct: gk.price_change_percentage_30d_in_currency, ret7dPct: gk.price_change_percentage_7d_in_currency,
    tvl: g.tvl || null, tvlChange7dPct: g.tvlPrev > 0 ? (g.tvl / g.tvlPrev - 1) * 100 : null,
    fees30d: f30 || null, feesPrev30d: sumBy(fees, g, "total60dto30d") || null,
    revenue30d: sumBy(revenue, g, "total30d") || null, holdersRevenue30d: sumBy(holders, g, "total30d"),
    category: g.category, llamaGroup: g.key,
  });
}
const scored = scoreCandidates(candidates);
let finalists = scored.filter((s) => s.score >= 1).slice(0, MAX_FINALISTS);
if (finalists.length < MIN_FINALISTS) finalists = scored.slice(0, MIN_FINALISTS);
const theses = finalists.map(buildThesis);
log(`${candidates.length} candidates with fundamentals, ${scored.length} with revenue, ${finalists.length} finalists`);

const wl = mergeWatchlist(readWatchlist(), theses.map((t) => ({ symbol: t.symbol, note: t.summary })));
writeWatchlist(wl);

// manual fields: keep what the operator already filled
const manualPath = "research/manual.json";
const manual: Record<string, Record<string, unknown>> = existsSync(manualPath) ? JSON.parse(readFileSync(manualPath, "utf8")) : {};
for (const t of theses) {
  manual[t.symbol] ??= {
    unlocks90d: "PENDENTE (data, % do supply, fonte)",
    top10HoldersPct: "PENDENTE",
    dailyActiveUsers: "PENDENTE",
    confirmedCatalysts: [],
    notes: "",
  };
}
writeFileSync(manualPath, JSON.stringify(manual, null, 2) + "\n");

// ---------- report ----------
const usd = (x: number) => (x >= 1e12 ? `US$ ${(x / 1e12).toFixed(2)} tri` : `US$ ${(x / 1e9).toFixed(1)} bi`);
const i = inputs;
const report = `# Pesquisa de mercado

Gerado em ${new Date().toISOString()} por \`npm run research\`, só com fontes grátis (Binance, CoinGecko, DefiLlama).
**Isto é uma triagem por dados, não recomendação de investimento.** Nada aqui entra no modo live sem a aprovação do operador em \`research/watchlist.json\`.

## Regime atual: **${regime.regime}**, viés **${regime.bias}**

${regime.reasons.map((r) => `- ${r}`).join("\n")}

| indicador | BTC | ETH |
|---|---|---|
| preço | ${i.btc.price.toFixed(0)} | ${i.eth.price.toFixed(0)} |
| retorno 7d / 30d | ${i.btc.ret7dPct.toFixed(1)}% / ${i.btc.ret30dPct.toFixed(1)}% | ${i.eth.ret7dPct.toFixed(1)}% / ${i.eth.ret30dPct.toFixed(1)}% |
| EMA50 vs EMA200 (diário) | ${i.btc.emaGapPct.toFixed(1)}% | ${i.eth.emaGapPct.toFixed(1)}% |
| preço vs EMA200 | ${((i.btc.price / i.btc.ema200 - 1) * 100).toFixed(1)}% | ${((i.eth.price / i.eth.ema200 - 1) * 100).toFixed(1)}% |
| vol anualizada 30d / 1 ano | ${i.btc.vol30.toFixed(0)}% / ${i.btc.vol365.toFixed(0)}% | ${i.eth.vol30.toFixed(0)}% / ${i.eth.vol365.toFixed(0)}% |
| funding médio 7d (por 8h) | ${i.fundingAvg7dPct.btc.toFixed(4)}% | ${i.fundingAvg7dPct.eth.toFixed(4)}% |
| open interest 30d | ${i.oiChange30dPct.btc?.toFixed(1) ?? "?"}% | ${i.oiChange30dPct.eth?.toFixed(1) ?? "?"}% |

- Market cap total: ${usd(i.totalMcapUsd)}; dominância do BTC: ${i.btcDominancePct.toFixed(1)}%
- Stablecoins: ${usd(i.stablecoinSupplyUsd)} (7d ${i.stablecoinChange7dPct >= 0 ? "+" : ""}${i.stablecoinChange7dPct.toFixed(2)}%, 30d ${i.stablecoinChange30dPct >= 0 ? "+" : ""}${i.stablecoinChange30dPct.toFixed(2)}%)
- Macro (DXY, juros, FOMC/CPI): sem fonte grátis confiável integrada; avaliar à parte.

### Rotação de narrativa (24h; a API grátis não dá 7d/30d por setor)

| mais fortes | 24h | mais fracos | 24h |
|---|---|---|---|
${Array.from({ length: 5 }, (_, k) => {
  const a = cats[k];
  const b = cats[cats.length - 1 - k];
  return `| ${a?.name ?? ""} | ${a?.market_cap_change_24h?.toFixed(1) ?? ""}% | ${b?.name ?? ""} | ${b?.market_cap_change_24h?.toFixed(1) ?? ""}% |`;
}).join("\n")}

## Setups assimétricos: ${theses.length} finalistas

Universo: perps USDT da Binance com volume 24h ≥ US$ ${MIN_PERP_VOLUME / 1e6} mi que também são protocolos com receita no DefiLlama (${candidates.length} candidatos, ${scored.length} com receita). Pontuação: P/S relativo ao grupo, receita para holders, float (mcap/FDV), crescimento de fees, desconexão preço × uso e funding.

O que **não** dá para medir de graça e precisa de preenchimento manual em \`research/manual.json\`: unlocks, concentração de holders, usuários ativos e catalisadores confirmados. Até lá, nenhum catalisador é tratado como confirmado.

${theses.map((t, k) => `### ${k + 1}. ${t.name} (${t.symbol}) — pontuação ${t.score}

| métrica | valor |
|---|---|
${Object.entries(t.metrics).map(([a, b]) => `| ${a} | ${b} |`).join("\n")}

**Tese**
${t.thesis.length ? t.thesis.map((x) => `- ${x}`).join("\n") : "- sem ponto forte destacado (entrou só para completar o mínimo de finalistas)"}

**Catalisadores**
- Confirmados: ${t.catalysts.confirmed.length ? t.catalysts.confirmed.join("; ") : "nenhum verificado ainda"}
- Especulativos: ${t.catalysts.speculative.length ? t.catalysts.speculative.join("; ") : "nenhum identificado pelos dados"}

**Bear case**
${t.bearCase.map((x) => `- ${x}`).join("\n")}

**O que invalida a tese**
${t.invalidation.map((x) => `- ${x}`).join("\n")}

**Pendente (manual)**
${t.pendingManual.map((x) => `- [ ] ${x}`).join("\n")}
`).join("\n")}

## Como isso entra no robô

- \`research/watchlist.json\` = os 8 majors do backtest + estes finalistas. Em paper, o robô opera todos. Em live, só os que o operador marcar \`"approvedForLive": true\`.
- O Reflexo decide entradas por candle com base em preço, volatilidade e funding; a tese fundamental decide **o que** observar, não **quando** entrar.
`;
writeFileSync("research/REPORT.md", report);
log("wrote research/REPORT.md, regime.json, watchlist.json, manual.json");
