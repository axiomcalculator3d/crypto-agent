import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Verdict } from "../reflex/types.ts";
import type { Side } from "../types.ts";

export interface OpenTrade {
  id: number;
  symbol: string;
  side: Side;
  qty: number;
  entry: number;
  entryTs: number;
  stop: number;
  tp: number;
  pWin: number;
}

export interface VerdictRow {
  ts: number;
  symbol: string;
  close: number;
  atr: number;
  pLong: number;
  pShort: number;
  confidence: number;
  choice: string;
  action: string;
}

/** Append-mostly SQLite journal: every candle's verdict and decision, orders, trades, equity and risk state. */
export class Journal {
  readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS verdicts (
        ts INTEGER NOT NULL, symbol TEXT NOT NULL, close REAL, atr REAL,
        p_long REAL, p_short REAL, p_neutral REAL, confidence REAL, choice TEXT,
        regime TEXT, toxic_p REAL, sq_long REAL, sq_short REAL, action TEXT, reasons TEXT,
        PRIMARY KEY (ts, symbol)
      );
      CREATE TABLE IF NOT EXISTS orders (
        client_id TEXT PRIMARY KEY, ts INTEGER NOT NULL, symbol TEXT NOT NULL, kind TEXT NOT NULL,
        side TEXT, qty REAL, price REAL, status TEXT NOT NULL, detail TEXT
      );
      CREATE TABLE IF NOT EXISTS trades (
        id INTEGER PRIMARY KEY AUTOINCREMENT, symbol TEXT NOT NULL, side TEXT NOT NULL, qty REAL NOT NULL,
        entry REAL NOT NULL, entry_ts INTEGER NOT NULL, stop REAL NOT NULL, tp REAL NOT NULL, p_win REAL,
        exit REAL, exit_ts INTEGER, pnl REAL, reason TEXT
      );
      CREATE TABLE IF NOT EXISTS equity (ts INTEGER PRIMARY KEY, equity REAL NOT NULL);
      CREATE TABLE IF NOT EXISTS events (ts INTEGER NOT NULL, level TEXT NOT NULL, message TEXT NOT NULL);
    `);
  }

  get<T>(key: string, fallback: T): T {
    const row = this.db.prepare("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as T) : fallback;
  }

  set(key: string, value: unknown): void {
    this.db.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, JSON.stringify(value));
  }

  verdict(ts: number, symbol: string, close: number, atr: number, v: Verdict, action: string, reasons: string[]): void {
    const p = v.direction.probabilities;
    this.db
      .prepare(`INSERT OR REPLACE INTO verdicts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(ts, symbol, close, atr, p.long, p.short, p.neutral, v.direction.confidence, v.direction.choice, v.regime.choice,
        v.toxicFlow.p, v.setupQuality.long, v.setupQuality.short, action, reasons.join("; "));
  }

  verdictsSince(ts: number): VerdictRow[] {
    return this.db
      .prepare("SELECT ts, symbol, close, atr, p_long AS pLong, p_short AS pShort, confidence, choice, action FROM verdicts WHERE ts >= ? ORDER BY ts")
      .all(ts) as unknown as VerdictRow[];
  }

  hasOrder(clientId: string): boolean {
    return this.db.prepare("SELECT 1 FROM orders WHERE client_id = ?").get(clientId) !== undefined;
  }

  order(o: { clientId: string; ts: number; symbol: string; kind: string; side?: string; qty?: number; price?: number; status: string; detail?: string }): void {
    this.db
      .prepare("INSERT OR REPLACE INTO orders VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(o.clientId, o.ts, o.symbol, o.kind, o.side ?? null, o.qty ?? null, o.price ?? null, o.status, o.detail ?? null);
  }

  openTrade(t: Omit<OpenTrade, "id">): number {
    const r = this.db
      .prepare("INSERT INTO trades (symbol, side, qty, entry, entry_ts, stop, tp, p_win) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(t.symbol, t.side, t.qty, t.entry, t.entryTs, t.stop, t.tp, t.pWin);
    return Number(r.lastInsertRowid);
  }

  findOpenTrade(symbol: string): OpenTrade | null {
    const r = this.db
      .prepare("SELECT id, symbol, side, qty, entry, entry_ts AS entryTs, stop, tp, p_win AS pWin FROM trades WHERE symbol = ? AND exit_ts IS NULL ORDER BY id DESC LIMIT 1")
      .get(symbol) as unknown as OpenTrade | undefined;
    return r ?? null;
  }

  closeTrade(id: number, exit: number, exitTs: number, pnl: number, reason: string): void {
    this.db.prepare("UPDATE trades SET exit = ?, exit_ts = ?, pnl = ?, reason = ? WHERE id = ?").run(exit, exitTs, pnl, reason, id);
  }

  closedTradesSince(ts: number): { symbol: string; side: Side; pnl: number; reason: string; pWin: number; entryTs: number; exitTs: number }[] {
    return this.db
      .prepare("SELECT symbol, side, pnl, reason, p_win AS pWin, entry_ts AS entryTs, exit_ts AS exitTs FROM trades WHERE exit_ts >= ? ORDER BY exit_ts")
      .all(ts) as never;
  }

  equity(ts: number, equity: number): void {
    this.db.prepare("INSERT OR REPLACE INTO equity VALUES (?, ?)").run(ts, equity);
  }

  equitySince(ts: number): { ts: number; equity: number }[] {
    return this.db.prepare("SELECT ts, equity FROM equity WHERE ts >= ? ORDER BY ts").all(ts) as never;
  }

  event(ts: number, level: "info" | "warn" | "error", message: string): void {
    this.db.prepare("INSERT INTO events VALUES (?, ?, ?)").run(ts, level, message);
  }

  eventsSince(ts: number): { ts: number; level: string; message: string }[] {
    return this.db.prepare("SELECT ts, level, message FROM events WHERE ts >= ? ORDER BY ts").all(ts) as never;
  }

  close(): void {
    this.db.close();
  }
}
