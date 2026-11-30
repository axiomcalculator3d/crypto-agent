/**
 * Chronological copy simulation (pure). Markets pay out on the date they resolved,
 * which frees cash for later copies. Optional quality filters skip copies that are
 * likely to be bad for a follower.
 */
import { CopyBook, type CopyCfg, delayedFillPrice, type TraderTrade } from "./engine.ts";

export interface Resolution {
  /** epoch s; null = not resolved yet */
  resolvedAt: number | null;
  /** token id -> payout per share (1 or 0) */
  final: Record<string, number>;
}

export interface CopyFilters {
  /** Skip a buy if the market moved more than this (in price units, 0.02 = 2¢) against us after the delay. */
  maxPriceMove: number | null;
  /** Skip buys outside this price band (e.g. 0.02..0.98). */
  minPrice: number | null;
  maxPrice: number | null;
  /** Max cost in one market (condition), as a fraction of the bankroll. */
  maxMarketPct: number | null;
  /** Stop new buys while equity is this far below its peak (0.3 = 30%). */
  maxDrawdown: number | null;
}

/** 0.03 -> 3 (avoids 3.0000000000000004 in labels) */
const pct = (x: number) => +(x * 100).toFixed(1);

export const NO_FILTERS: CopyFilters = { maxPriceMove: null, minPrice: null, maxPrice: null, maxMarketPct: null, maxDrawdown: null };
export const QUALITY_FILTERS: CopyFilters = { maxPriceMove: 0.02, minPrice: 0.03, maxPrice: 0.97, maxMarketPct: 0.1, maxDrawdown: 0.3 };

export interface SimRow {
  ts: number;
  side: "BUY" | "SELL";
  title: string;
  outcome: string;
  traderPrice: number;
  traderUsdc: number;
  ourPrice: number | null;
  ourUsdc: number;
  action: "copiado" | "pulado";
  reason?: string;
}

export interface SimResult {
  pnl: number;
  realized: number;
  openValue: number;
  fees: number;
  slippageUsdc: number;
  copied: number;
  skipped: number;
  skipReasons: Record<string, number>;
  maxDrawdownPct: number;
  /** Equity after each event; open positions valued at cost. */
  curve: { ts: number; equity: number }[];
  rows: SimRow[];
  open: { title: string; outcome: string; shares: number; cost: number; value: number }[];
  settledWins: number;
  settledLosses: number;
}

export interface SimInput {
  trades: TraderTrade[];
  /** Market price `cfg.delaySec` after a trade, or null if unknown. */
  priceAfterDelay: (t: TraderTrade) => number | null;
  resolutions: Map<string, Resolution>;
  /** Current best bid for tokens still open at the end (only used when `to` is now). */
  marks?: Map<string, number>;
  cfg: CopyCfg;
  filters?: CopyFilters;
  /** Only copy trades with ts in [from, to); settle resolutions up to `to`. */
  from?: number;
  to?: number;
}

export function simulateCopy(x: SimInput): SimResult {
  const f = x.filters ?? NO_FILTERS;
  const from = x.from ?? -Infinity;
  const to = x.to ?? Infinity;
  const book = new CopyBook(x.cfg);
  const marketCost = new Map<string, number>();
  const tokenCondition = new Map<string, string>();
  const rows: SimRow[] = [];
  const curve: { ts: number; equity: number }[] = [];
  const skipReasons: Record<string, number> = {};
  let slippage = 0;
  let peak = x.cfg.bankroll;
  let maxDd = 0;
  let wins = 0;
  let losses = 0;

  type Ev = { ts: number; kind: 0 | 1; t?: TraderTrade; cond?: string };
  const events: Ev[] = [];
  for (const t of x.trades) if (t.ts < to) events.push({ ts: t.ts, kind: 1, t });
  for (const [cond, r] of x.resolutions) if (r.resolvedAt != null && r.resolvedAt < to) events.push({ ts: r.resolvedAt, kind: 0, cond });
  // settlements before trades at the same second
  events.sort((a, b) => a.ts - b.ts || a.kind - b.kind);

  const skip = (t: TraderTrade, reason: string) => {
    skipReasons[reason] = (skipReasons[reason] ?? 0) + 1;
    rows.push({ ts: t.ts, side: t.side, title: t.title, outcome: t.outcome, traderPrice: t.price, traderUsdc: t.size * t.price, ourPrice: null, ourUsdc: 0, action: "pulado", reason });
  };

  for (const e of events) {
    if (e.kind === 0) {
      const r = x.resolutions.get(e.cond!)!;
      for (const [tok, payout] of Object.entries(r.final)) {
        const p = book.positions.get(tok);
        if (!p) continue;
        const pnl = book.settle(tok, payout);
        if (pnl >= 0) wins++;
        else losses++;
      }
    } else {
      const t = e.t!;
      tokenCondition.set(t.tokenId, t.conditionId);
      if (t.ts < from) {
        book.observe(t); // learn the trader's holdings before our window starts
        continue;
      }
      const plan = book.plan(t);
      const mkt = x.priceAfterDelay(t);
      if (plan.action === "skip") skip(t, plan.reason);
      else if (plan.action === "buy") {
        const eq = book.equity();
        const dd = (peak - eq) / peak;
        const cost = marketCost.get(t.conditionId) ?? 0;
        if (f.maxDrawdown != null && dd > f.maxDrawdown) skip(t, `filtro: drawdown da cópia > ${pct(f.maxDrawdown)}%`);
        else if (f.minPrice != null && t.price < f.minPrice) skip(t, `filtro: preço < ${pct(f.minPrice)}¢`);
        else if (f.maxPrice != null && t.price > f.maxPrice) skip(t, `filtro: preço > ${pct(f.maxPrice)}¢`);
        else if (f.maxPriceMove != null && mkt != null && mkt - t.price > f.maxPriceMove) skip(t, `filtro: preço andou > ${pct(f.maxPriceMove)}¢`);
        else {
          let usdc = plan.usdc;
          if (f.maxMarketPct != null) usdc = Math.min(usdc, f.maxMarketPct * x.cfg.bankroll - cost);
          if (usdc < x.cfg.minUsdc) skip(t, "filtro: limite por mercado");
          else {
            const px = delayedFillPrice("BUY", t.price, mkt);
            book.buy(t, usdc / px, px);
            marketCost.set(t.conditionId, cost + usdc);
            slippage += (px - t.price) * (usdc / px);
            rows.push({ ts: t.ts, side: "BUY", title: t.title, outcome: t.outcome, traderPrice: t.price, traderUsdc: t.size * t.price, ourPrice: px, ourUsdc: usdc, action: "copiado" });
          }
        }
      } else {
        const px = delayedFillPrice("SELL", t.price, mkt);
        slippage += (t.price - px) * plan.shares;
        book.sell(t.tokenId, plan.shares, px);
        rows.push({ ts: t.ts, side: "SELL", title: t.title, outcome: t.outcome, traderPrice: t.price, traderUsdc: t.size * t.price, ourPrice: px, ourUsdc: plan.shares * px, action: "copiado" });
      }
      book.observe(t);
    }
    const eq = book.equity();
    peak = Math.max(peak, eq);
    maxDd = Math.max(maxDd, (peak - eq) / peak);
    curve.push({ ts: e.ts, equity: eq });
  }

  const marks = x.marks ?? new Map<string, number>();
  const open = [...book.positions.values()].map((p) => {
    const m = marks.get(p.tokenId);
    return { title: p.title, outcome: p.outcome, shares: p.shares, cost: p.cost, value: m != null ? p.shares * m : p.cost };
  });
  const openValue = open.reduce((s, p) => s + p.value, 0);
  const finalEq = book.cash + openValue;
  const copied = rows.filter((r) => r.action === "copiado").length;
  return {
    pnl: finalEq - x.cfg.bankroll,
    realized: book.realized,
    openValue,
    fees: book.fees,
    slippageUsdc: slippage,
    copied,
    skipped: rows.length - copied,
    skipReasons,
    maxDrawdownPct: maxDd * 100,
    curve,
    rows,
    open,
    settledWins: wins,
    settledLosses: losses,
  };
}

/** Keep at most n points of a curve (always keeps the last). */
export const thin = <T>(xs: T[], n: number) => xs.filter((_, i) => i % Math.max(1, Math.floor(xs.length / n)) === 0 || i === xs.length - 1);
