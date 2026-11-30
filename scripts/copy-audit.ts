/**
 * Audit of copy-trading candidates, done the honest way:
 *  - SELECTION period (older history): decide approve / reject with fixed rules
 *  - TEST period (last TEST_DAYS, never used to decide): what happened next
 * Each copy uses the quality filters, a delay, real prices after the delay, fees,
 * and markets paid on their resolution date. Sizing is normalized per trader so a
 * typical buy of theirs becomes ~US$ 25 of ours.
 * Writes reports/copy-audit.json and .md. Run: npm run copy-audit
 */
import { readFileSync, writeFileSync } from "node:fs";
import { DEFAULT_COPY } from "../src/copy/engine.ts";
import { loadWalletData } from "../src/copy/history.ts";
import { QUALITY_FILTERS, simulateCopy, thin } from "../src/copy/simulate.ts";

const HISTORY_DAYS = Number(process.env.AUDIT_HISTORY_DAYS ?? 180);
const TEST_DAYS = Number(process.env.AUDIT_TEST_DAYS ?? 60);
const TARGET_TRADE_USDC = 25;
// approval rule, fixed before looking at the test period
const RULE = { minCopied: 20, minPnl: 0, maxDrawdownPct: 30 };

const cands = (JSON.parse(readFileSync("config/copy-candidates.json", "utf8")) as { wallets: { wallet: string; label: string; source: string }[] }).wallets;
const now = Math.floor(Date.now() / 1000);
const start = now - HISTORY_DAYS * 86400;
const cutoff = now - TEST_DAYS * 86400;
const t0 = Date.now();
const log = (m: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : 0;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const out: any[] = [];
for (const c of cands) {
  try {
    const d = await loadWalletData(c.wallet, { start, delaySec: DEFAULT_COPY.delaySec, log });
    const selTrades = d.trades.filter((t) => t.ts < cutoff);
    const med = median(selTrades.filter((t) => t.side === "BUY").map((t) => t.size * t.price));
    const ratio = med > 0 ? Math.min(1, Math.max(0.002, TARGET_TRADE_USDC / med)) : DEFAULT_COPY.ratio;
    const cfg = { ...DEFAULT_COPY, ratio };
    const base = { trades: d.trades, priceAfterDelay: d.priceAfterDelay, resolutions: d.resolutions, cfg, filters: QUALITY_FILTERS };
    const sel = simulateCopy({ ...base, from: start, to: cutoff });
    const test = simulateCopy({ ...base, from: cutoff, to: now + 1, marks: d.marks });
    const reasons: string[] = [];
    if (sel.copied < RULE.minCopied) reasons.push(`só ${sel.copied} cópias na seleção (mín. ${RULE.minCopied})`);
    if (!(sel.pnl > RULE.minPnl)) reasons.push(`P&L da cópia na seleção ${sel.pnl.toFixed(0)}`);
    if (sel.maxDrawdownPct > RULE.maxDrawdownPct) reasons.push(`drawdown ${sel.maxDrawdownPct.toFixed(0)}% > ${RULE.maxDrawdownPct}%`);
    const approved = reasons.length === 0;
    const pick = (r: typeof sel) => ({
      pnl: r.pnl, pnlPct: (r.pnl / cfg.bankroll) * 100, maxDrawdownPct: r.maxDrawdownPct, copied: r.copied, skipped: r.skipped,
      wins: r.settledWins, losses: r.settledLosses, fees: r.fees, slippage: r.slippageUsdc,
    });
    const traderPnl = d.stats ? d.stats.all_time_pnl.realized_market_pnl + d.stats.all_time_pnl.unrealized_pnl : null;
    out.push({
      ...c, trades: d.trades.length, selTrades: selTrades.length, testTrades: d.trades.length - selTrades.length,
      medianBuyUsdc: med, ratio, traderPnlAllTime: traderPnl,
      categories: [...new Set(d.trades.map((t) => t.title.split(" ").slice(0, 3).join(" ")))].slice(0, 4),
      selection: pick(sel), test: pick(test), approved, reasons,
      curve: thin([...sel.curve, ...test.curve.map((p) => ({ ...p, equity: p.equity + sel.pnl }))], 200).map((p) => ({ ts: p.ts, pnl: p.equity - cfg.bankroll })),
    });
    log(`${c.label}: seleção ${sel.pnl.toFixed(0)} (${sel.copied} cópias, DD ${sel.maxDrawdownPct.toFixed(0)}%) → ${approved ? "APROVADO" : "reprovado"} | teste ${test.pnl.toFixed(0)}`);
  } catch (e) {
    out.push({ ...c, error: (e as Error).message });
    log(`${c.label}: erro ${(e as Error).message}`);
  }
  writeReport(false); // the dashboard shows partial results while the rest runs
}
writeReport(true);

function writeReport(done: boolean) {
const ok = out.filter((x) => "approved" in x);
const app = ok.filter((x) => x.approved);
const rej = ok.filter((x) => !x.approved);
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const summary = {
  candidates: out.length,
  approved: app.length,
  approvedPositiveInTest: app.filter((x) => x.test.pnl > 0).length,
  rejectedPositiveInTest: rej.filter((x) => x.test.pnl > 0).length,
  avgTestPnlApproved: avg(app.map((x) => x.test.pnl)),
  avgTestPnlRejected: avg(rej.map((x) => x.test.pnl)),
  portfolioTestPnl: app.reduce((s, x) => s + x.test.pnl, 0),
};
const report = {
  generatedAt: new Date().toISOString(),
  done,
  progress: { done: out.length, total: cands.length },
  window: { start, cutoff, end: now, historyDays: HISTORY_DAYS, testDays: TEST_DAYS },
  rule: RULE, filters: QUALITY_FILTERS, bankrollPerTrader: DEFAULT_COPY.bankroll, targetTradeUsdc: TARGET_TRADE_USDC,
  summary, traders: out,
};
writeFileSync("reports/copy-audit.json", JSON.stringify(report, null, 2));

const f = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(0)}`;
const day = (s: number) => new Date(s * 1000).toISOString().slice(0, 10);
writeFileSync(
  "reports/copy-audit.md",
  `# Auditoria de traders para cópia (paper)

${done ? "" : `**Parcial: ${out.length} de ${cands.length} traders.** `}Gerado em ${report.generatedAt} por \`npm run copy-audit\`. Dinheiro fictício. Não é recomendação de investimento.

- **Seleção:** ${day(start)} a ${day(cutoff)}. Regra fixa: ≥ ${RULE.minCopied} cópias, P&L da cópia > 0, drawdown ≤ ${RULE.maxDrawdownPct}%.
- **Teste:** ${day(cutoff)} a ${day(now)}. Não foi usado para decidir; mostra o que aconteceu depois.
- Banca de US$ ${DEFAULT_COPY.bankroll} por trader, compra típica dele vira ~US$ ${TARGET_TRADE_USDC} sua, atraso ${DEFAULT_COPY.delaySec} s, taxa ${DEFAULT_COPY.feePct}%, filtros de qualidade ligados.

**Resultado:** ${summary.approved} de ${ok.length} aprovados na seleção; ${summary.approvedPositiveInTest} deles ficaram positivos no teste. Entre os reprovados, ${summary.rejectedPositiveInTest} ficaram positivos no teste. P&L médio no teste: aprovados ${Number.isFinite(summary.avgTestPnlApproved) ? f(summary.avgTestPnlApproved) : "—"}, reprovados ${Number.isFinite(summary.avgTestPnlRejected) ? f(summary.avgTestPnlRejected) : "—"}.

| trader | trades (sel/teste) | seleção: P&L / DD / cópias | veredito | teste: P&L / DD / cópias |
|---|---|---|---|---|
${out.map((x) => ("error" in x ? `| ${x.label} | erro: ${x.error} | | | |` : `| ${x.label} | ${x.selTrades}/${x.testTrades} | ${f(x.selection.pnl)} / ${x.selection.maxDrawdownPct.toFixed(0)}% / ${x.selection.copied} | ${x.approved ? "✅ aprovado" : `❌ ${x.reasons.join("; ")}`} | ${f(x.test.pnl)} / ${x.test.maxDrawdownPct.toFixed(0)}% / ${x.test.copied} |`)).join("\n")}
`,
);
if (done) log(`aprovados ${summary.approved}/${ok.length}; positivos no teste entre aprovados ${summary.approvedPositiveInTest}; carteira de aprovados no teste ${f(summary.portfolioTestPnl)}`);
}
