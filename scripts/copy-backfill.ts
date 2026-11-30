/**
 * "What if I had copied this wallet?" Replays the wallet's whole history in time order:
 * our sizing, a delay, the real price after the delay (never better than the trader's)
 * plus half a cent, Polycopy's 0.5% fee, and each market paid out on the date it resolved.
 * Runs once without filters and once with the quality filters.
 * Writes reports/copy-<wallet>.json and .md. Run: npm run copy-backfill -- <wallet>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { DEFAULT_COPY } from "../src/copy/engine.ts";
import { loadWalletData } from "../src/copy/history.ts";
import { NO_FILTERS, QUALITY_FILTERS, simulateCopy, thin } from "../src/copy/simulate.ts";

const wallet = (process.argv[2] ?? process.env.COPY_WALLETS?.split(",")[0] ?? "").toLowerCase();
if (!/^0x[0-9a-f]{40}$/.test(wallet)) throw new Error("uso: npm run copy-backfill -- 0xCARTEIRA");
const cfg = {
  ...DEFAULT_COPY,
  bankroll: Number(process.env.COPY_BANKROLL ?? DEFAULT_COPY.bankroll),
  ratio: Number(process.env.COPY_RATIO ?? DEFAULT_COPY.ratio),
};
const tag = process.env.COPY_TAG ? `-${process.env.COPY_TAG.replace(/[^a-z0-9]/gi, "")}` : "";
const t0 = Date.now();
const log = (m: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);

const d = await loadWalletData(wallet, { delaySec: cfg.delaySec, log });
const base = { trades: d.trades, priceAfterDelay: d.priceAfterDelay, resolutions: d.resolutions, marks: d.marks, cfg };
const plain = simulateCopy({ ...base, filters: NO_FILTERS });
const filtered = simulateCopy({ ...base, filters: QUALITY_FILTERS });
const traderPnl = d.stats ? d.stats.all_time_pnl.realized_market_pnl + d.stats.all_time_pnl.unrealized_pnl : null;

const summary = (r: typeof plain) => ({
  startEquity: cfg.bankroll,
  finalEquity: cfg.bankroll + r.pnl,
  pnl: r.pnl,
  realized: r.realized,
  unrealizedMarked: r.openValue - r.open.reduce((s, p) => s + p.cost, 0),
  fees: r.fees,
  slippageUsdc: r.slippageUsdc,
  copied: r.copied,
  skipped: r.skipped,
  skipReasons: r.skipReasons,
  maxDrawdownPct: r.maxDrawdownPct,
  settledWins: r.settledWins,
  settledLosses: r.settledLosses,
  perfectCopyPnl: traderPnl != null ? traderPnl * cfg.ratio : null,
});

mkdirSync("reports", { recursive: true });
const result = {
  wallet,
  generatedAt: new Date().toISOString(),
  cfg,
  filters: QUALITY_FILTERS,
  period: { from: d.trades[0]!.ts, to: d.trades.at(-1)!.ts },
  trader: { trades: d.trades.length, pnl: traderPnl, biggestWin: d.stats?.biggest_win ?? null, volumeUsdc: d.trades.reduce((s, t) => s + t.size * t.price, 0) },
  copy: summary(plain),
  copyFiltered: summary(filtered),
  // P&L of the copy over time (open positions at cost until they resolve)
  curve: thin(plain.curve, 400).map((c) => ({ ts: c.ts, realized: c.equity - cfg.bankroll })),
  curveFiltered: thin(filtered.curve, 400).map((c) => ({ ts: c.ts, realized: c.equity - cfg.bankroll })),
  recent: plain.rows.slice(-60).reverse(),
  open: plain.open.sort((a, b) => b.cost - a.cost),
};
writeFileSync(`reports/copy-${wallet}${tag}.json`, JSON.stringify(result, null, 2));

const usd = (x: number | null) => (x == null ? "?" : `${x < 0 ? "−" : ""}US$ ${Math.abs(x).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}`);
const row = (name: string, s: ReturnType<typeof summary>) =>
  `| ${name} | **${usd(s.pnl)}** (${((s.pnl / cfg.bankroll) * 100).toFixed(1)}%) | ${s.maxDrawdownPct.toFixed(1)}% | ${s.copied} / ${s.skipped} | ${s.settledWins}/${s.settledLosses} | ${usd(s.slippageUsdc)} | ${usd(s.fees)} |`;
writeFileSync(
  `reports/copy-${wallet}${tag}.md`,
  `# Simulação: copiar ${wallet}

Gerado em ${result.generatedAt} por \`npm run copy-backfill\`. Dinheiro fictício. Não é recomendação de investimento.

**Premissas:** banca de ${usd(cfg.bankroll)}, ${cfg.ratio * 100}% de cada compra do trader (máx. ${cfg.maxTradePct * 100}% da banca por trade, mínimo ${usd(cfg.minUsdc)}), atraso de ${cfg.delaySec} s, preço nunca melhor que o do trader + 0,5¢, taxa de ${cfg.feePct}%. Vendas copiadas na mesma fração. Cada mercado paga $1/$0 **na data em que resolveu**; o que segue aberto é marcado no melhor bid atual.

Período ${new Date(result.period.from * 1000).toISOString().slice(0, 10)} a ${new Date(result.period.to * 1000).toISOString().slice(0, 10)} · ${d.trades.length} trades · P&L do trader ${usd(traderPnl)} · "cópia perfeita" (× ${cfg.ratio}) ${usd(result.copy.perfectCopyPnl)}

| versão | P&L | DD máx | copiados / pulados | mercados ganhos/perdidos | atraso+spread | taxas |
|---|---|---|---|---|---|---|
${row("sem filtros", result.copy)}
${row("com filtros de qualidade", result.copyFiltered)}

Filtros: pular compra se o preço andou mais de 2¢ após o atraso, preço fora de 3¢–97¢, no máximo 10% da banca por mercado, parar de comprar se a cópia cair 30% do pico.
`,
);
log(`sem filtros ${usd(result.copy.pnl)} (DD ${result.copy.maxDrawdownPct.toFixed(1)}%) | com filtros ${usd(result.copyFiltered.pnl)} (DD ${result.copyFiltered.maxDrawdownPct.toFixed(1)}%) | cópia perfeita ${usd(result.copy.perfectCopyPnl)}`);
