/**
 * Read-only local dashboard. Binds to 127.0.0.1 only and never places orders.
 * Reads the journals (state/journal-<mode>.sqlite), heartbeat, research and reports.
 * Started by the agent (npm run agent) or alone: npm run dashboard
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { copyJournalPath, openCopyJournal } from "../copy/live.ts";
import { userStats } from "../copy/polymarket.ts";
import { parseCopyWallets } from "../copy/wallets.ts";
import { createServer, type Server } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { loadConfigFile } from "../config.ts";
import { FAPI } from "../data/binance.ts";
import { CANDLE_MS } from "../types.ts";
import { PAGE } from "./page.ts";

export const JOURNALS: Record<string, string> = {
  "paper-sim": "state/journal-paper-sim.sqlite",
  demo: "state/journal-demo.sqlite",
  drill: "state/journal-drill.sqlite",
  live: "state/journal-live.sqlite",
};

const readJson = <T>(path: string, fallback: T): T => {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return fallback;
  }
};

async function prices(symbols: string[]): Promise<Record<string, number>> {
  if (symbols.length === 0) return {};
  try {
    const r = await fetch(`${FAPI}/fapi/v1/ticker/price`, { signal: AbortSignal.timeout(8_000) });
    const rows = (await r.json()) as { symbol: string; price: string }[];
    const want = new Set(symbols);
    return Object.fromEntries(rows.filter((x) => want.has(x.symbol)).map((x) => [x.symbol, Number(x.price)]));
  } catch {
    return {};
  }
}

function backtestHeadline(): string {
  if (!existsSync("reports/backtest.md")) return "";
  const md = readFileSync("reports/backtest.md", "utf8");
  const m = md.match(/## Resultado em uma frase\s+([\s\S]*?)\n## /);
  return (m?.[1] ?? "").replace(/\*\*/g, "").trim();
}

export async function stateFor(mode: string) {
  const cfg = loadConfigFile();
  const path = JOURNALS[mode];
  const hb = readJson<{ ts?: string; mode?: string; equity?: number; risk?: string; decisions?: Record<string, number> } | null>("state/heartbeat.json", null);
  const base = {
    mode,
    available: Object.entries(JOURNALS).filter(([, p]) => existsSync(p)).map(([m]) => m),
    heartbeat: hb,
    lockPid: existsSync("state/agent.lock") ? Number(readFileSync("state/agent.lock", "utf8")) : null,
    config: { minDirectionConfidence: cfg.strategy.minDirectionConfidence, minSetupQuality: cfg.strategy.minSetupQuality, horizon: cfg.strategy.horizon, risk: cfg.risk },
    regime: readJson<unknown>("research/regime.json", null),
    watchlist: readJson<unknown>("research/watchlist.json", null),
    backtest: backtestHeadline(),
    researchUpdated: existsSync("research/REPORT.md") ? statSync("research/REPORT.md").mtimeMs : null,
  };
  if (!path || !existsSync(path)) return { ...base, journal: null };
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const kv = Object.fromEntries(
      (db.prepare("SELECT key, value FROM kv").all() as { key: string; value: string }[])
        .filter((r) => r.key !== "paper")
        .map((r) => [r.key, JSON.parse(r.value)]),
    );
    const paper = db.prepare("SELECT value FROM kv WHERE key = 'paper'").get() as { value: string } | undefined;
    const since = Date.now() - 14 * 86_400_000;
    const equity = db.prepare("SELECT ts, equity FROM equity WHERE ts >= ? ORDER BY ts").all(since) as { ts: number; equity: number }[];
    const open = db
      .prepare("SELECT id, symbol, side, qty, entry, entry_ts AS entryTs, stop, tp, p_win AS pWin FROM trades WHERE exit_ts IS NULL ORDER BY id")
      .all() as { symbol: string; side: string; qty: number; entry: number; entryTs: number }[];
    const closed = db
      .prepare("SELECT id, symbol, side, qty, entry, exit, entry_ts AS entryTs, exit_ts AS exitTs, pnl, reason, p_win AS pWin FROM trades WHERE exit_ts IS NOT NULL ORDER BY exit_ts DESC LIMIT 50")
      .all();
    const lastTs = (db.prepare("SELECT MAX(ts) AS t FROM verdicts").get() as { t: number | null }).t;
    const verdicts = lastTs
      ? db
          .prepare(
            `SELECT v.* FROM verdicts v JOIN (SELECT symbol, MAX(ts) AS mts FROM verdicts GROUP BY symbol) m
             ON v.symbol = m.symbol AND v.ts = m.mts ORDER BY v.symbol`,
          )
          .all()
      : [];
    const counts = db
      .prepare("SELECT action, COUNT(*) AS n FROM verdicts WHERE ts >= ? GROUP BY action")
      .all(Date.now() - 86_400_000) as { action: string; n: number }[];
    const maxConf = db.prepare("SELECT symbol, choice, MAX(confidence) AS c FROM verdicts WHERE ts >= ?").get(Date.now() - 86_400_000);
    const events = db.prepare("SELECT ts, level, message FROM events ORDER BY ts DESC LIMIT 40").all();
    const px = await prices(open.map((o) => o.symbol));
    const lastCandle = lastTs ?? 0;
    return {
      ...base,
      journal: {
        kv,
        paperCash: paper ? (JSON.parse(paper.value) as { cash: number }).cash : null,
        equity,
        open: open.map((o) => ({
          ...o,
          price: px[o.symbol] ?? null,
          barsHeld: lastCandle ? Math.max(0, Math.floor((lastCandle + CANDLE_MS - o.entryTs) / CANDLE_MS)) : 0,
        })),
        closed,
        verdicts,
        counts24h: Object.fromEntries(counts.map((c) => [c.action, c.n])),
        maxConf24h: maxConf,
        events,
      },
    };
  } finally {
    db.close();
  }
}

const statsCache = new Map<string, { at: number; v: unknown }>();
async function cachedStats(wallet: string) {
  const c = statsCache.get(wallet);
  if (c && Date.now() - c.at < 5 * 60_000) return c.v;
  const v = await userStats(wallet).catch(() => null);
  statsCache.set(wallet, { at: Date.now(), v });
  return v;
}

let geoCache: { at: number; v: { blocked: boolean; country: string; region: string } | null } | null = null;
/** Polymarket's own answer on whether this connection may open positions (cached 1 h). */
async function geoblock() {
  if (geoCache && Date.now() - geoCache.at < 3600_000) return geoCache.v;
  let v = null;
  try {
    const r = await fetch("https://polymarket.com/api/geoblock", { signal: AbortSignal.timeout(8_000) });
    const j = (await r.json()) as { blocked: boolean; country: string; region: string };
    v = { blocked: Boolean(j.blocked), country: String(j.country), region: String(j.region) };
  } catch {}
  geoCache = { at: Date.now(), v };
  return v;
}

/** Polymarket paper-copy state for every followed or backfilled wallet. */
export async function copyState() {
  const followed = new Map(parseCopyWallets(process.env.COPY_WALLETS, Number(process.env.COPY_RATIO ?? 0.02)).map((w) => [w.wallet, w.ratio]));
  const wallets = new Set<string>(followed.keys());
  if (existsSync("reports")) for (const f of readdirSync("reports")) {
    const m = f.match(/^copy-(0x[0-9a-f]{40})\.json$/);
    if (m) wallets.add(m[1]!);
  }
  const out = [];
  for (const wallet of wallets) {
    const backfill = readJson<unknown>(`reports/copy-${wallet}.json`, null);
    const path = copyJournalPath(wallet);
    let live: unknown = null;
    if (existsSync(path)) {
      const db = openCopyJournal(path, true);
      try {
        const kv = Object.fromEntries((db.prepare("SELECT key, value FROM kv").all() as { key: string; value: string }[]).map((r) => [r.key, JSON.parse(r.value)]));
        live = {
          kv,
          fills: db.prepare("SELECT * FROM fills ORDER BY trader_ts DESC LIMIT 100").all(),
          settlements: db.prepare("SELECT * FROM settlements ORDER BY ts DESC LIMIT 50").all(),
          equity: db.prepare("SELECT ts, equity FROM equity ORDER BY ts").all(),
        };
      } finally {
        db.close();
      }
    }
    out.push({ wallet, stats: await cachedStats(wallet), backfill, live, following: followed.has(wallet), ratio: followed.get(wallet) ?? null });
  }
  return { wallets: out, geoblock: await geoblock(), audit: readJson<unknown>("reports/copy-audit.json", null) };
}

async function candles(symbol: string) {
  const r = await fetch(`${FAPI}/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=15m&limit=96`, { signal: AbortSignal.timeout(8_000) });
  const rows = (await r.json()) as unknown[][];
  return rows.map((x) => ({ t: Number(x[0]), o: Number(x[1]), h: Number(x[2]), l: Number(x[3]), c: Number(x[4]) }));
}

export function startDashboard(port = Number(process.env.DASHBOARD_PORT ?? 8787)): Server {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    try {
      if (url.pathname === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(PAGE);
      } else if (url.pathname === "/api/state") {
        const mode = url.searchParams.get("mode") ?? "paper-sim";
        if (!(mode in JOURNALS)) throw new Error("unknown mode");
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify(await stateFor(mode)));
      } else if (url.pathname === "/api/copy") {
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify(await copyState()));
      } else if (url.pathname === "/api/candles") {
        const symbol = url.searchParams.get("symbol") ?? "";
        if (!/^[A-Z0-9]{2,30}$/.test(symbol)) throw new Error("bad symbol");
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify(await candles(symbol)));
      } else {
        res.writeHead(404).end();
      }
    } catch (e) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: (e as Error).message }));
    }
  });
  server.on("error", (e) => console.error(`painel não iniciou: ${(e as Error).message}`));
  server.listen(port, "127.0.0.1", () => console.log(`painel em http://localhost:${port}`));
  return server;
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/dashboard/server.ts")) startDashboard();
