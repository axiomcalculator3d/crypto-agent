/**
 * Live paper copy of a Polymarket wallet. Polls the wallet's trades every `pollSec`,
 * copies each new one against the REAL order book at that moment (walks the asks/bids),
 * settles resolved markets at $1/$0 and snapshots equity. No orders are ever sent.
 * Journal: state/copy-<wallet>.sqlite
 */
import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { CopyBook, type CopyCfg, type TraderTrade, walkBook } from "./engine.ts";
import { orderBook, tokenInfo, walletPositions, walletTrades } from "./polymarket.ts";
import { QUALITY_FILTERS } from "./simulate.ts";

type Log = (level: "info" | "warn" | "error", msg: string) => void;

export const copyJournalPath = (wallet: string) => `state/copy-${wallet.toLowerCase()}.sqlite`;

export function openCopyJournal(path: string, readOnly = false): DatabaseSync {
  if (!readOnly) mkdirSync("state", { recursive: true });
  const db = readOnly ? new DatabaseSync(path, { readOnly: true }) : new DatabaseSync(path);
  if (!readOnly)
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS fills (
        id TEXT PRIMARY KEY, ts INTEGER NOT NULL, trader_ts INTEGER NOT NULL, side TEXT NOT NULL, token_id TEXT NOT NULL,
        title TEXT, outcome TEXT, trader_price REAL, trader_size REAL, our_price REAL, our_shares REAL, our_usdc REAL,
        delay_s INTEGER, status TEXT NOT NULL, reason TEXT
      );
      CREATE TABLE IF NOT EXISTS settlements (token_id TEXT PRIMARY KEY, ts INTEGER NOT NULL, title TEXT, outcome TEXT, final_price REAL, pnl REAL);
      CREATE TABLE IF NOT EXISTS equity (ts INTEGER PRIMARY KEY, equity REAL NOT NULL, cash REAL, realized REAL);
    `);
  return db;
}

export function startCopyFollower(opts: { wallet: string; cfg: CopyCfg; log: Log; pollSec?: number }) {
  const wallet = opts.wallet.toLowerCase();
  const db = openCopyJournal(copyJournalPath(wallet));
  const get = <T>(k: string, d: T): T => {
    const r = db.prepare("SELECT value FROM kv WHERE key = ?").get(k) as { value: string } | undefined;
    return r ? (JSON.parse(r.value) as T) : d;
  };
  const set = (k: string, v: unknown) =>
    db.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(k, JSON.stringify(v));
  const saved = get<ReturnType<CopyBook["toJSON"]> | null>("book", null);
  const book = saved ? CopyBook.fromJSON(opts.cfg, saved) : new CopyBook(opts.cfg);
  let busy = false;
  let polls = 0;

  const record = (t: TraderTrade, status: string, f: { price?: number; shares?: number; usdc?: number }, reason?: string) =>
    db
      .prepare("INSERT OR IGNORE INTO fills VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(t.id, Date.now(), t.ts, t.side, t.tokenId, t.title, t.outcome, t.price, t.size, f.price ?? null, f.shares ?? null, f.usdc ?? null,
        Math.round(Date.now() / 1000 - t.ts), status, reason ?? null);
  const seen = (id: string) => db.prepare("SELECT 1 FROM fills WHERE id = ?").get(id) !== undefined;

  async function init() {
    if (get("startedAt", 0)) return;
    // follow from now on; learn the trader's current holdings so later sells copy the right fraction
    for (const p of await walletPositions(wallet)) book.traderShares.set(p.token_id, p.current_size);
    set("startedAt", Date.now());
    set("lastTs", Math.floor(Date.now() / 1000));
    set("cfg", opts.cfg);
    set("book", book.toJSON());
    opts.log("info", `copiando ${wallet} em paper a partir de agora (banca ${opts.cfg.bankroll} USDC fictícios, ${book.traderShares.size} posições do trader conhecidas)`);
  }

  async function processTrade(t: TraderTrade) {
    const plan = book.plan(t);
    if (plan.action === "skip") {
      record(t, "pulado", {}, plan.reason);
    } else {
      const ob = await orderBook(t.tokenId);
      if (!ob) record(t, "pulado", {}, "sem livro de ofertas");
      else if (plan.action === "buy") {
        // same quality filters as the simulation (src/copy/simulate.ts)
        const q = QUALITY_FILTERS;
        const bestAsk = ob.asks.length ? Math.min(...ob.asks.map((a) => a.price)) : null;
        const posCost = book.positions.get(t.tokenId)?.cost ?? 0;
        const marks = new Map(Object.entries(get<Record<string, number>>("marks", {})));
        const eq = book.equity(marks);
        const peak = Math.max(opts.cfg.bankroll, (db.prepare("SELECT MAX(equity) AS m FROM equity").get() as { m: number | null }).m ?? 0);
        const usdc = Math.min(plan.usdc, q.maxMarketPct! * opts.cfg.bankroll - posCost);
        let why: string | null = null;
        if ((peak - eq) / peak > q.maxDrawdown!) why = `filtro: drawdown da cópia > ${q.maxDrawdown! * 100}%`;
        else if (t.price < q.minPrice! || t.price > q.maxPrice!) why = "filtro: preço fora de 3¢–97¢";
        else if (bestAsk != null && bestAsk - t.price > q.maxPriceMove!) why = `filtro: preço andou ${((bestAsk - t.price) * 100).toFixed(1)}¢`;
        else if (usdc < opts.cfg.minUsdc) why = "filtro: limite por mercado";
        const f = why ? null : walkBook(ob.asks, "buy", { usdc });
        if (why) record(t, "pulado", {}, why);
        else if (!f || f.shares <= 0) record(t, "pulado", {}, "sem liquidez");
        else {
          book.buy(t, f.shares, f.avgPrice);
          record(t, f.partial ? "parcial" : "copiado", { price: f.avgPrice, shares: f.shares, usdc: f.usdc });
          opts.log("warn", `COPY BUY ${t.title} [${t.outcome}] ${f.shares.toFixed(2)} @ ${f.avgPrice.toFixed(3)} (trader ${t.price})`);
        }
      } else {
        const f = walkBook(ob.bids, "sell", { shares: plan.shares });
        if (f.shares <= 0) record(t, "pulado", {}, "sem liquidez");
        else {
          book.sell(t.tokenId, f.shares, f.avgPrice);
          record(t, f.partial ? "parcial" : "copiado", { price: f.avgPrice, shares: f.shares, usdc: f.usdc });
          opts.log("warn", `COPY SELL ${t.title} [${t.outcome}] ${f.shares.toFixed(2)} @ ${f.avgPrice.toFixed(3)} (trader ${t.price})`);
        }
      }
    }
    book.observe(t);
  }

  async function markAndSettle() {
    const marks: Record<string, number> = {};
    for (const p of [...book.positions.values()]) {
      const info = await tokenInfo(p.tokenId).catch(() => null);
      if (info?.resolved && info.final_price != null) {
        const pnl = book.settle(p.tokenId, info.final_price);
        db.prepare("INSERT OR REPLACE INTO settlements VALUES (?, ?, ?, ?, ?, ?)").run(p.tokenId, Date.now(), p.title, p.outcome, info.final_price, pnl);
        opts.log("warn", `COPY RESOLVIDO ${p.title} [${p.outcome}] → ${info.final_price === 1 ? "ganhou" : "perdeu"}, P&L ${pnl.toFixed(2)}`);
        continue;
      }
      const ob = await orderBook(p.tokenId);
      if (ob && ob.bids.length) marks[p.tokenId] = Math.max(...ob.bids.map((b) => b.price));
    }
    set("marks", marks);
    const eq = book.equity(new Map(Object.entries(marks)));
    db.prepare("INSERT OR REPLACE INTO equity VALUES (?, ?, ?, ?)").run(Date.now(), eq, book.cash, book.realized);
  }

  async function poll() {
    if (busy) return;
    busy = true;
    try {
      await init();
      const lastTs = get("lastTs", Math.floor(Date.now() / 1000));
      const trades = await walletTrades(wallet, Math.max(1, lastTs - 300));
      for (const t of trades) if (t.ts >= lastTs - 300 && !seen(t.id)) await processTrade(t);
      if (trades.length) set("lastTs", Math.max(lastTs, trades.at(-1)!.ts));
      if (polls++ % 10 === 0) await markAndSettle();
      set("book", book.toJSON());
      set("lastPoll", Date.now());
    } catch (e) {
      opts.log("warn", `copy ${wallet}: ${(e as Error).message}`);
    } finally {
      busy = false;
    }
  }

  void poll();
  const timer = setInterval(() => void poll(), (opts.pollSec ?? 30) * 1000);
  return { stop: () => (clearInterval(timer), db.close()) };
}
