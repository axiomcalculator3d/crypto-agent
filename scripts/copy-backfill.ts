/**
 * "What if I had copied this wallet?" Replays every trade of the wallet with our
 * sizing, a delay, the real market price after the delay (never better than the
 * trader's), half a cent of spread and Polycopy's 0.5% fee. Settles resolved
 * markets at $1/$0 and marks open ones at the best bid.
 * Writes reports/copy-<wallet>.json and .md. Run: npm run copy-backfill -- <wallet>
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { CopyBook, DEFAULT_COPY, delayedFillPrice } from "../src/copy/engine.ts";
import { orderBook, pool, priceAt, tokenInfo, userStats, walletTrades } from "../src/copy/polymarket.ts";

const wallet = (process.argv[2] ?? process.env.COPY_WALLETS?.split(",")[0] ?? "").toLowerCase();
if (!/^0x[0-9a-f]{40}$/.test(wallet)) throw new Error("uso: npm run copy-backfill -- 0xCARTEIRA");
const cfg = {
  ...DEFAULT_COPY,
  bankroll: Number(process.env.COPY_BANKROLL ?? DEFAULT_COPY.bankroll),
  ratio: Number(process.env.COPY_RATIO ?? DEFAULT_COPY.ratio),
};
// COPY_TAG writes a side report (sensitivity runs) without replacing the one the dashboard shows
const tag = process.env.COPY_TAG ? `-${process.env.COPY_TAG.replace(/[^a-z0-9]/gi, "")}` : "";
const t0 = Date.now();
const log = (m: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);

mkdirSync("data/polymarket", { recursive: true });
mkdirSync("reports", { recursive: true });
const cacheFile = `data/polymarket/prices-${wallet}.json`;
const cache: Record<string, number | null> = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, "utf8")) : {};

const stats = await userStats(wallet);
const trades = await walletTrades(wallet, 1);
log(`${trades.length} trades de ${wallet} (${new Date(trades[0]!.ts * 1000).toISOString().slice(0, 10)} → ${new Date(trades.at(-1)!.ts * 1000).toISOString().slice(0, 10)})`);

// market price `delaySec` after each trade (cached)
let done = 0;
await pool(trades, 8, async (t) => {
  const key = `${t.tokenId}:${t.ts + cfg.delaySec}`;
  if (!(key in cache)) {
    try {
      cache[key] = await priceAt(t.tokenId, t.ts + cfg.delaySec);
    } catch {
      cache[key] = null;
    }
  }
  if (++done % 500 === 0) {
    log(`preços: ${done}/${trades.length}`);
    writeFileSync(cacheFile, JSON.stringify(cache));
  }
});
writeFileSync(cacheFile, JSON.stringify(cache));

const book = new CopyBook(cfg);
interface Row { ts: number; side: string; title: string; outcome: string; traderPrice: number; traderUsdc: number; ourPrice: number | null; ourUsdc: number; action: string; reason?: string }
const rows: Row[] = [];
const curve: { ts: number; realized: number }[] = [];
let traderCopiedUsdc = 0;
const settledTokens = new Map<string, number>();

// tokens resolve over time; we only know the final state, so settle each token at its last trade
// of the backfill period when resolved (approximation: payout counted at the end, P&L is the same)
for (const t of trades) {
  const plan = book.plan(t);
  const mkt = cache[`${t.tokenId}:${t.ts + cfg.delaySec}`] ?? null;
  const px = delayedFillPrice(t.side, t.price, mkt);
  if (plan.action === "buy") {
    const shares = plan.usdc / px;
    book.buy(t, shares, px);
    traderCopiedUsdc += t.size * t.price;
    rows.push({ ts: t.ts, side: "BUY", title: t.title, outcome: t.outcome, traderPrice: t.price, traderUsdc: t.size * t.price, ourPrice: px, ourUsdc: plan.usdc, action: "copiado" });
  } else if (plan.action === "sell") {
    book.sell(t.tokenId, plan.shares, px);
    rows.push({ ts: t.ts, side: "SELL", title: t.title, outcome: t.outcome, traderPrice: t.price, traderUsdc: t.size * t.price, ourPrice: px, ourUsdc: plan.shares * px, action: "copiado" });
  } else {
    rows.push({ ts: t.ts, side: t.side, title: t.title, outcome: t.outcome, traderPrice: t.price, traderUsdc: t.size * t.price, ourPrice: null, ourUsdc: 0, action: "pulado", reason: plan.reason });
  }
  book.observe(t);
  curve.push({ ts: t.ts, realized: book.realized });
}

// resolve / mark what is still open
const open = [...book.positions.values()];
log(`${open.length} posições abertas ao fim da reprodução; conferindo resolução e preço atual`);
const marks = new Map<string, number>();
const openRows: { title: string; outcome: string; shares: number; cost: number; status: string; value: number }[] = [];
await pool(open, 8, async (p) => {
  const info = await tokenInfo(p.tokenId).catch(() => null);
  if (info?.resolved && info.final_price != null) {
    settledTokens.set(p.tokenId, info.final_price);
    return;
  }
  const ob = await orderBook(p.tokenId);
  const bid = ob ? Math.max(0, ...ob.bids.map((b) => b.price)) : 0;
  marks.set(p.tokenId, bid);
});
for (const [tok, fp] of settledTokens) book.settle(tok, fp);
const finalEquity = book.equity(marks);
for (const p of book.positions.values()) {
  const m = marks.get(p.tokenId) ?? 0;
  openRows.push({ title: p.title, outcome: p.outcome, shares: p.shares, cost: p.cost, status: "aberta", value: p.shares * m });
}

const copied = rows.filter((r) => r.action === "copiado");
const buys = copied.filter((r) => r.side === "BUY");
const slipCents = buys.reduce((s, r) => s + (r.ourPrice! - r.traderPrice) * (r.ourUsdc / r.ourPrice!), 0);
const traderPnl = stats ? stats.all_time_pnl.realized_market_pnl + stats.all_time_pnl.unrealized_pnl : null;
const result = {
  wallet,
  generatedAt: new Date().toISOString(),
  cfg,
  period: { from: trades[0]!.ts, to: trades.at(-1)!.ts },
  trader: { trades: trades.length, pnl: traderPnl, biggestWin: stats?.biggest_win ?? null, volumeUsdc: trades.reduce((s, t) => s + t.size * t.price, 0) },
  copy: {
    startEquity: cfg.bankroll,
    finalEquity,
    pnl: finalEquity - cfg.bankroll,
    realized: book.realized,
    unrealizedMarked: finalEquity - cfg.bankroll - book.realized,
    fees: book.fees,
    slippageUsdc: slipCents,
    copied: copied.length,
    skipped: rows.length - copied.length,
    skipReasons: Object.fromEntries(
      Object.entries(rows.filter((r) => r.reason).reduce<Record<string, number>>((a, r) => ((a[r.reason!] = (a[r.reason!] ?? 0) + 1), a), {})),
    ),
    perfectCopyPnl: traderPnl != null ? traderPnl * cfg.ratio : null,
  },
  curve: curve.filter((_, i) => i % Math.max(1, Math.floor(curve.length / 400)) === 0 || i === curve.length - 1),
  recent: rows.slice(-60).reverse(),
  open: openRows.sort((a, b) => b.cost - a.cost),
};
writeFileSync(`reports/copy-${wallet}${tag}.json`, JSON.stringify(result, null, 2));

const usd = (x: number | null) => (x == null ? "?" : `${x < 0 ? "−" : ""}US$ ${Math.abs(x).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}`);
const md = `# Simulação: copiar ${wallet}

Gerado em ${result.generatedAt} por \`npm run copy-backfill\`. Dinheiro fictício. Não é recomendação de investimento.

**Premissas:** banca de ${usd(cfg.bankroll)}, cada compra copiada com ${cfg.ratio * 100}% do valor do trader (máx. ${cfg.maxTradePct * 100}% da banca por trade, mínimo ${usd(cfg.minUsdc)}), atraso de ${cfg.delaySec} s, preço nunca melhor que o do trader + 0,5¢ de spread, taxa de ${cfg.feePct}% (a do Polycopy). Vendas copiadas na mesma fração da posição do trader. Mercados resolvidos pagam $1/$0; abertos marcados no melhor bid atual.

| | resultado |
|---|---|
| Período | ${new Date(result.period.from * 1000).toISOString().slice(0, 10)} a ${new Date(result.period.to * 1000).toISOString().slice(0, 10)} |
| Trades do trader | ${trades.length} (volume ${usd(result.trader.volumeUsdc)}) |
| P&L do trader (Polymarket) | ${usd(traderPnl)} |
| "Cópia perfeita" (P&L do trader × ${cfg.ratio}) | ${usd(result.copy.perfectCopyPnl)} |
| **Sua cópia simulada** | **${usd(result.copy.pnl)}** (${((result.copy.pnl / cfg.bankroll) * 100).toFixed(1)}% da banca) |
| realizado / aberto marcado | ${usd(result.copy.realized)} / ${usd(result.copy.unrealizedMarked)} |
| Custo do atraso + spread | ${usd(slipCents)} |
| Taxas | ${usd(book.fees)} |
| Trades copiados / pulados | ${copied.length} / ${rows.length - copied.length} |
| Motivos de pulo | ${Object.entries(result.copy.skipReasons).map(([k, v]) => `${k}: ${v}`).join("; ") || "—"} |
`;
writeFileSync(`reports/copy-${wallet}${tag}.md`, md);
log(`cópia simulada: P&L ${usd(result.copy.pnl)} | cópia perfeita ${usd(result.copy.perfectCopyPnl)} | copiados ${copied.length}, pulados ${rows.length - copied.length}`);
