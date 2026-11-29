import type { Journal } from "../journal/journal.ts";
import type { Candle, FundingPoint, Side } from "../types.ts";
import { CANDLE_MS } from "../types.ts";
import type { Exchange, ExPosition, Fill, MarketRules } from "./Exchange.ts";

/** Real market data, simulated account. */
export interface MarketData {
  closedCandles(symbol: string, limit: number): Promise<Candle[]>;
  funding(symbol: string, since: number): Promise<FundingPoint[]>;
  price(symbol: string): Promise<number>;
  rules(symbol: string): Promise<MarketRules>;
}

interface SimPos {
  side: Side;
  qty: number;
  entry: number;
  stop: number | null;
  tp: number | null;
  /** Candles with open time <= this are already settled. */
  settledTo: number;
  fundingTo: number;
}

interface SimState {
  cash: number;
  positions: Record<string, SimPos>;
}

/**
 * Paper trading with no keys: fills at the live price plus slippage and taker fee,
 * stops and targets checked against each new closed candle (stop first if both),
 * funding charged at the real rates. State lives in the journal so restarts are safe.
 */
export class PaperSimExchange implements Exchange {
  readonly name = "paper-sim";

  constructor(
    private md: MarketData,
    private journal: Journal,
    private opts: { startEquity: number; feePct: number; slippagePct: number; now: () => number },
  ) {}

  private get s(): SimState {
    return this.journal.get<SimState>("paper", { cash: this.opts.startEquity, positions: {} });
  }

  private save(s: SimState) {
    this.journal.set("paper", s);
  }

  async init(symbols: string[]) {
    this.save(this.s);
    const ok: string[] = [];
    const skipped: { symbol: string; reason: string }[] = [];
    for (const s of symbols) {
      try {
        await this.md.rules(s);
        ok.push(s);
      } catch (e) {
        skipped.push({ symbol: s, reason: (e as Error).message });
      }
    }
    return { ok, skipped };
  }

  closedCandles = (symbol: string, limit: number) => this.md.closedCandles(symbol, limit);
  funding = (symbol: string, since: number) => this.md.funding(symbol, since);
  rules = (symbol: string) => this.md.rules(symbol);

  async equity(): Promise<number> {
    const s = this.s;
    let e = s.cash;
    for (const [sym, p] of Object.entries(s.positions)) {
      const px = await this.md.price(sym);
      e += (p.side === "long" ? 1 : -1) * p.qty * (px - p.entry);
    }
    return e;
  }

  async positions(): Promise<ExPosition[]> {
    return Object.entries(this.s.positions).map(([symbol, p]) => ({ symbol, side: p.side, qty: p.qty, entry: p.entry }));
  }

  async protection(symbol: string) {
    const p = this.s.positions[symbol];
    return { stop: p?.stop != null, tp: p?.tp != null };
  }

  async marketOrder(symbol: string, side: "buy" | "sell", qty: number, _clientId: string, reduceOnly: boolean): Promise<Fill> {
    const s = this.s;
    const px = await this.md.price(symbol);
    const slip = this.opts.slippagePct / 100;
    const price = side === "buy" ? px * (1 + slip) : px * (1 - slip);
    const fee = (qty * price * this.opts.feePct) / 100;
    const pos = s.positions[symbol];
    if (reduceOnly) {
      if (!pos) throw new Error(`reduce-only order with no position on ${symbol}`);
      const q = Math.min(qty, pos.qty);
      this.realize(s, symbol, pos, q, price);
      s.cash -= fee;
    } else {
      if (pos) throw new Error(`paper-sim supports one position per symbol (${symbol})`);
      const now = this.opts.now();
      const lastClosedOpen = Math.floor(now / CANDLE_MS) * CANDLE_MS - CANDLE_MS;
      s.positions[symbol] = { side: side === "buy" ? "long" : "short", qty, entry: price, stop: null, tp: null, settledTo: lastClosedOpen, fundingTo: now };
      s.cash -= fee;
    }
    this.save(s);
    return { price, qty };
  }

  private realize(s: SimState, symbol: string, p: SimPos, qty: number, price: number) {
    s.cash += (p.side === "long" ? 1 : -1) * qty * (price - p.entry);
    p.qty -= qty;
    if (p.qty <= 1e-12) delete s.positions[symbol];
  }

  async placeStop(symbol: string, _posSide: Side, price: number, _clientId: string): Promise<void> {
    const s = this.s;
    const p = s.positions[symbol];
    if (!p) throw new Error(`no position on ${symbol}`);
    p.stop = price;
    this.save(s);
  }

  async placeTakeProfit(symbol: string, _posSide: Side, price: number, _clientId: string): Promise<void> {
    const s = this.s;
    const p = s.positions[symbol];
    if (!p) throw new Error(`no position on ${symbol}`);
    p.tp = price;
    this.save(s);
  }

  async cancelProtection(symbol: string): Promise<void> {
    const s = this.s;
    const p = s.positions[symbol];
    if (p) {
      p.stop = null;
      p.tp = null;
      this.save(s);
    }
  }

  async settle(symbol: string, candles: Candle[], funding: FundingPoint[]) {
    const s = this.s;
    const p = s.positions[symbol];
    const closed: { side: Side; qty: number; price: number; reason: string; ts: number }[] = [];
    if (!p) return { closed };
    const slip = this.opts.slippagePct / 100;
    for (const f of funding) {
      if (f.t > p.fundingTo && f.t <= this.opts.now()) {
        const mark = candles.filter((c) => c.t <= f.t).at(-1)?.c ?? p.entry;
        s.cash -= (p.side === "long" ? 1 : -1) * f.rate * p.qty * mark;
        p.fundingTo = f.t;
      }
    }
    for (const c of candles) {
      if (c.t <= p.settledTo) continue;
      p.settledTo = c.t;
      const hitSl = p.stop != null && (p.side === "long" ? c.l <= p.stop : c.h >= p.stop);
      const hitTp = p.tp != null && (p.side === "long" ? c.h >= p.tp : c.l <= p.tp);
      if (!hitSl && !hitTp) continue;
      const level = hitSl ? p.stop! : p.tp!;
      const gapped = hitSl && (p.side === "long" ? c.o < level : c.o > level);
      const raw = gapped ? c.o : level;
      const price = p.side === "long" ? raw * (1 - slip) : raw * (1 + slip);
      const qty = p.qty;
      s.cash -= (qty * price * this.opts.feePct) / 100;
      this.realize(s, symbol, p, qty, price);
      closed.push({ side: p.side, qty, price, reason: hitSl ? "stop" : "target", ts: c.t + CANDLE_MS });
      break;
    }
    this.save(s);
    return { closed };
  }
}
