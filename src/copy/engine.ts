/**
 * Pure copy-trading book for Polymarket (paper). No I/O.
 * Shares pay $1 if the outcome happens, $0 if not.
 */

export interface TraderTrade {
  id: string;
  /** epoch seconds */
  ts: number;
  side: "BUY" | "SELL";
  tokenId: string;
  conditionId: string;
  size: number;
  price: number;
  title: string;
  outcome: string;
  slug: string;
}

export interface CopyCfg {
  /** Starting paper bankroll, USDC. */
  bankroll: number;
  /** Our USDC per trader USDC (0.02 = copy 2% of each trade). */
  ratio: number;
  /** Max USDC per copied buy, as a fraction of the starting bankroll. */
  maxTradePct: number;
  /** Polymarket's practical minimum order. */
  minUsdc: number;
  /** Fee on each fill, % (Polycopy charges 0.5%). */
  feePct: number;
  /** Charge Polymarket's taker fee on every copy (see venueFee). */
  venueFees: boolean;
  /** Seconds between the trader's fill and ours. */
  delaySec: number;
}

export const DEFAULT_COPY: CopyCfg = { bankroll: 5000, ratio: 0.02, maxTradePct: 0.05, minUsdc: 1, feePct: 0.5, venueFees: true, delaySec: 60 };

export interface Pos {
  tokenId: string;
  title: string;
  outcome: string;
  slug: string;
  shares: number;
  /** Total paid including fees. */
  cost: number;
}

export type Plan =
  | { action: "buy"; usdc: number }
  | { action: "sell"; shares: number }
  | { action: "skip"; reason: string };

export interface Level {
  price: number;
  size: number;
}

export interface Fill {
  shares: number;
  avgPrice: number;
  usdc: number;
  partial: boolean;
}

/** Walk an order book. Buying spends up to `usdc` on asks (cheapest first); selling sells `shares` into bids (highest first). */
export function walkBook(levels: Level[], side: "buy" | "sell", amount: { usdc?: number; shares?: number }): Fill {
  const book = [...levels].filter((l) => l.size > 0 && l.price > 0 && l.price < 1).sort((a, b) => (side === "buy" ? a.price - b.price : b.price - a.price));
  let shares = 0;
  let usdc = 0;
  if (side === "buy") {
    let left = amount.usdc ?? 0;
    for (const l of book) {
      if (left <= 1e-9) break;
      const take = Math.min(l.size, left / l.price);
      shares += take;
      usdc += take * l.price;
      left -= take * l.price;
    }
    return { shares, usdc, avgPrice: shares > 0 ? usdc / shares : 0, partial: left > 1e-6 };
  }
  let left = amount.shares ?? 0;
  for (const l of book) {
    if (left <= 1e-9) break;
    const take = Math.min(l.size, left);
    shares += take;
    usdc += take * l.price;
    left -= take;
  }
  return { shares, usdc, avgPrice: shares > 0 ? usdc / shares : 0, partial: left > 1e-6 };
}

export class CopyBook {
  cash: number;
  realized = 0;
  fees = 0;
  positions = new Map<string, Pos>();
  /** Trader's share count per token, as far as we have observed it. */
  traderShares = new Map<string, number>();

  constructor(readonly cfg: CopyCfg) {
    this.cash = cfg.bankroll;
  }

  /** What we would do for this trader trade (call before observe()). */
  plan(t: TraderTrade): Plan {
    if (t.side === "BUY") {
      const traderUsdc = t.size * t.price;
      let usdc = traderUsdc * this.cfg.ratio;
      const cap = this.cfg.maxTradePct * this.cfg.bankroll;
      if (usdc > cap) usdc = cap;
      const spendable = this.cash / (1 + this.cfg.feePct / 100);
      if (usdc > spendable) usdc = spendable;
      if (usdc < this.cfg.minUsdc) return { action: "skip", reason: usdc >= spendable - 1e-9 ? "sem caixa" : `abaixo do mínimo de US$ ${this.cfg.minUsdc}` };
      return { action: "buy", usdc };
    }
    const ours = this.positions.get(t.tokenId);
    if (!ours || ours.shares <= 0) return { action: "skip", reason: "sem posição para vender" };
    const theirs = this.traderShares.get(t.tokenId) ?? 0;
    const frac = theirs > 0 ? Math.min(1, t.size / theirs) : 1;
    return { action: "sell", shares: ours.shares * frac };
  }

  /** Track the trader's own position so later sells copy the same fraction. */
  observe(t: TraderTrade): void {
    const cur = this.traderShares.get(t.tokenId) ?? 0;
    this.traderShares.set(t.tokenId, Math.max(0, cur + (t.side === "BUY" ? t.size : -t.size)));
  }

  buy(t: Pick<TraderTrade, "tokenId" | "title" | "outcome" | "slug">, shares: number, price: number): void {
    if (shares <= 0) return;
    const gross = shares * price;
    const fee = (gross * this.cfg.feePct) / 100 + (this.cfg.venueFees ? venueFee(t.title, shares, price) : 0);
    this.cash -= gross + fee;
    this.fees += fee;
    const p = this.positions.get(t.tokenId) ?? { tokenId: t.tokenId, title: t.title, outcome: t.outcome, slug: t.slug, shares: 0, cost: 0 };
    p.shares += shares;
    p.cost += gross + fee;
    this.positions.set(t.tokenId, p);
  }

  sell(tokenId: string, shares: number, price: number): number {
    const p = this.positions.get(tokenId);
    if (!p || shares <= 0) return 0;
    const q = Math.min(shares, p.shares);
    const gross = q * price;
    const fee = (gross * this.cfg.feePct) / 100 + (this.cfg.venueFees ? venueFee(p.title, q, price) : 0);
    const basis = p.cost * (q / p.shares);
    const pnl = gross - fee - basis;
    this.cash += gross - fee;
    this.fees += fee;
    this.realized += pnl;
    p.shares -= q;
    p.cost -= basis;
    if (p.shares <= 1e-9) this.positions.delete(tokenId);
    return pnl;
  }

  /** Market resolved: each share pays finalPrice (1 or 0). */
  settle(tokenId: string, finalPrice: number): number {
    const p = this.positions.get(tokenId);
    if (!p) return 0;
    const proceeds = p.shares * finalPrice;
    const pnl = proceeds - p.cost;
    this.cash += proceeds;
    this.realized += pnl;
    this.positions.delete(tokenId);
    return pnl;
  }

  /** Cash plus open positions marked at `marks` (falls back to cost). */
  equity(marks: Map<string, number> = new Map()): number {
    let e = this.cash;
    for (const p of this.positions.values()) {
      const m = marks.get(p.tokenId);
      e += m != null ? p.shares * m : p.cost;
    }
    return e;
  }

  toJSON() {
    return { cash: this.cash, realized: this.realized, fees: this.fees, positions: [...this.positions.values()], traderShares: [...this.traderShares] };
  }

  static fromJSON(cfg: CopyCfg, j: ReturnType<CopyBook["toJSON"]>): CopyBook {
    const b = new CopyBook(cfg);
    b.cash = j.cash;
    b.realized = j.realized;
    b.fees = j.fees;
    for (const p of j.positions) b.positions.set(p.tokenId, p);
    for (const [k, v] of j.traderShares) b.traderShares.set(k, v);
    return b;
  }
}

/**
 * Polymarket's taker fee (a copier always takes liquidity): shares × rate × p × (1 − p).
 * Rate by category per docs.polymarket.com/trading/fees: crypto 1% (5m/15m up-down 5%), geopolitics 0,
 * most others 5%. Unknown categories use 5% (conservative).
 */
export function venueFeeRate(title: string): number {
  const t = title.toLowerCase();
  if (/up or down/.test(t) && /\b(5|15) ?(m|min)/.test(t)) return 0.05;
  if (/bitcoin|btc|ethereum|\beth\b|solana|\bsol\b|xrp|dogecoin|crypto|bnb/.test(t)) return 0.01;
  return 0.05;
}
export const venueFee = (title: string, shares: number, price: number) => shares * venueFeeRate(title) * price * (1 - price);

/** Backfill fill price: never better than the trader, plus half a cent of spread. */
export function delayedFillPrice(side: "BUY" | "SELL", traderPrice: number, marketPriceAfterDelay: number | null): number {
  const m = marketPriceAfterDelay ?? traderPrice;
  if (side === "BUY") return Math.min(0.999, Math.max(traderPrice, m) + 0.005);
  return Math.max(0.001, Math.min(traderPrice, m) - 0.005);
}
