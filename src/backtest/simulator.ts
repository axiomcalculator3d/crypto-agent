import type { Config } from "../config.ts";
import { decide } from "../decision/gate.ts";
import { positionSize } from "../decision/sizing.ts";
import type { FeatureRow } from "../features/features.ts";
import type { Verdict } from "../reflex/types.ts";
import { assessRisk } from "../risk/riskLayer.ts";
import type { Candle, FundingPoint, Side } from "../types.ts";
import { CANDLE_MS } from "../types.ts";

export interface SimAsset {
  symbol: string;
  candles: Candle[];
  features: (FeatureRow | null)[];
  funding: FundingPoint[];
}

export type VerdictFn = (symbol: string, i: number) => { verdict: Verdict; calibrated: boolean } | null;

export interface Trade {
  symbol: string;
  side: Side;
  entryT: number;
  exitT: number;
  entry: number;
  exit: number;
  qty: number;
  pWin: number;
  /** Net of fees and funding. */
  pnl: number;
  /** pnl / initial risk. */
  r: number;
  reason: string;
}

export interface SimResult {
  trades: Trade[];
  equity: { t: number; equity: number }[];
  startEquity: number;
  finalEquity: number;
  maxDrawdownPct: number;
  /** Candles where the model-side gate passed (before risk/slots). */
  signals: number;
  killed: boolean;
  holdReasons: Record<string, number>;
}

interface Pos {
  symbol: string;
  side: Side;
  qty: number;
  entry: number;
  stop: number;
  tp: number;
  entryIdx: number;
  entryT: number;
  barsHeld: number;
  pWin: number;
  risk: number;
  costs: number;
}

export interface SimOpts {
  startEquity?: number;
  startT?: number;
  endT?: number;
  inWatchlist?: (symbol: string) => boolean;
}

export function simulate(assets: SimAsset[], verdictFn: VerdictFn, cfg: Config, opts: SimOpts = {}): SimResult {
  const s = cfg.strategy;
  const fee = s.takerFeePct / 100;
  const slip = s.slippagePct / 100;
  const startEquity = opts.startEquity ?? 10_000;
  const startT = opts.startT ?? -Infinity;
  const endT = opts.endT ?? Infinity;

  const index = new Map<string, Map<number, number>>();
  const times = new Set<number>();
  for (const a of assets) {
    const m = new Map<number, number>();
    a.candles.forEach((c, i) => {
      if (c.t >= startT && c.t < endT) {
        m.set(c.t, i);
        times.add(c.t);
      }
    });
    index.set(a.symbol, m);
  }
  const timeline = [...times].sort((x, y) => x - y);
  const bySymbol = new Map(assets.map((a) => [a.symbol, a]));
  const fundPtr = new Map(assets.map((a) => [a.symbol, 0]));

  let cash = startEquity;
  let peak = startEquity;
  let dayStart = startEquity;
  let day = -1;
  let killLatched = false;
  let maxDd = 0;
  let signals = 0;
  const positions = new Map<string, Pos>();
  const trades: Trade[] = [];
  const equity: { t: number; equity: number }[] = [];
  const holdReasons: Record<string, number> = {};
  const lastClose = new Map<string, number>();

  const close = (p: Pos, price: number, t: number, reason: string) => {
    const dir = p.side === "long" ? 1 : -1;
    const exitFee = p.qty * price * fee;
    const gross = dir * p.qty * (price - p.entry);
    cash += gross - exitFee;
    const pnl = gross - exitFee - p.costs;
    trades.push({
      symbol: p.symbol, side: p.side, entryT: p.entryT, exitT: t, entry: p.entry, exit: price,
      qty: p.qty, pWin: p.pWin, pnl, r: pnl / p.risk, reason,
    });
    positions.delete(p.symbol);
  };

  const markEquity = () => {
    let e = cash;
    for (const p of positions.values()) {
      const px = lastClose.get(p.symbol)!;
      e += (p.side === "long" ? 1 : -1) * p.qty * (px - p.entry);
    }
    return e;
  };

  for (const T of timeline) {
    // 1. update open positions with this candle: stops/targets intrabar, funding
    for (const p of [...positions.values()]) {
      const a = bySymbol.get(p.symbol)!;
      const i = index.get(p.symbol)!.get(T);
      if (i === undefined || i <= p.entryIdx) continue;
      const c = a.candles[i]!;
      let fp = fundPtr.get(p.symbol)!;
      while (fp < a.funding.length && a.funding[fp]!.t <= c.t) fp++;
      while (fp < a.funding.length && a.funding[fp]!.t <= c.t + CANDLE_MS) {
        const charge = (p.side === "long" ? 1 : -1) * a.funding[fp]!.rate * p.qty * c.c;
        cash -= charge;
        p.costs += charge;
        fp++;
      }
      fundPtr.set(p.symbol, fp);
      p.barsHeld++;
      const hitSl = p.side === "long" ? c.l <= p.stop : c.h >= p.stop;
      const hitTp = p.side === "long" ? c.h >= p.tp : c.l <= p.tp;
      const adverse = (px: number) => (p.side === "long" ? px * (1 - slip) : px * (1 + slip));
      if (hitSl) {
        // a gap through the stop fills at the open, not at the stop
        const gapped = p.side === "long" ? c.o < p.stop : c.o > p.stop;
        close(p, adverse(gapped ? c.o : p.stop), c.t + CANDLE_MS, "stop");
      } else if (hitTp) close(p, adverse(p.tp), c.t + CANDLE_MS, "target");
    }
    for (const a of assets) {
      const i = index.get(a.symbol)!.get(T);
      if (i !== undefined) lastClose.set(a.symbol, a.candles[i]!.c);
    }

    // 2. equity and risk
    let eq = markEquity();
    const d = Math.floor(T / 86_400_000);
    if (d !== day) {
      day = d;
      dayStart = eq;
    }
    peak = Math.max(peak, eq);
    maxDd = Math.max(maxDd, ((peak - eq) / peak) * 100);
    let risk = assessRisk(
      { equity: eq, peakEquity: peak, dayStartEquity: dayStart, openPositions: positions.size, killLatched },
      cfg.risk,
    );
    if (risk.latchKill) killLatched = true;

    // 3. decisions at the close
    for (const a of assets) {
      const i = index.get(a.symbol)!.get(T);
      if (i === undefined) continue;
      const f = a.features[i];
      const v = f ? verdictFn(a.symbol, i) : null;
      const pos = positions.get(a.symbol) ?? null;
      const c = a.candles[i]!;
      if (!f || !v) {
        if (pos && risk.state === "kill") close(pos, pos.side === "long" ? c.c * (1 - slip) : c.c * (1 + slip), c.t + CANDLE_MS, "risk kill");
        continue;
      }
      const dec = decide(
        {
          verdict: v.verdict,
          risk: { state: risk.state, canOpen: risk.canOpen },
          position: pos ? { side: pos.side, barsHeld: pos.barsHeld } : null,
          inWatchlist: opts.inWatchlist ? opts.inWatchlist(a.symbol) : true,
        },
        s,
      );
      if (dec.action === "hold") {
        if (!pos) {
          const modelOnly = dec.reasons.every((r) => r.startsWith("risk") || r.startsWith("no free") || r.startsWith("not in"));
          if (modelOnly) signals++;
          for (const r of dec.reasons) {
            const key = r.replace(/[\d.]+/g, "#");
            holdReasons[key] = (holdReasons[key] ?? 0) + 1;
          }
        }
        continue;
      }
      if (dec.action === "exit") {
        close(pos!, pos!.side === "long" ? c.c * (1 - slip) : c.c * (1 + slip), c.t + CANDLE_MS, dec.reason);
        continue;
      }
      signals++;
      const side = dec.side;
      const entry = side === "long" ? c.c * (1 + slip) : c.c * (1 - slip);
      const dist = s.slAtr * f.atr;
      const stop = side === "long" ? entry - dist : entry + dist;
      const tp = side === "long" ? entry + s.rr * dist : entry - s.rr * dist;
      const size = positionSize(
        { equity: eq, entry, stop, pWin: dec.pWin, rr: s.rr, calibrated: v.calibrated, step: 1e-9, minQty: 0, minNotional: 5 },
        cfg,
      );
      if (size.qty <= 0) {
        holdReasons[`size: ${size.reason}`] = (holdReasons[`size: ${size.reason}`] ?? 0) + 1;
        continue;
      }
      const entryFee = size.qty * entry * fee;
      cash -= entryFee;
      positions.set(a.symbol, {
        symbol: a.symbol, side, qty: size.qty, entry, stop, tp, entryIdx: i, entryT: c.t + CANDLE_MS,
        barsHeld: 0, pWin: dec.pWin, risk: size.qty * dist, costs: entryFee,
      });
      eq = markEquity();
      risk = assessRisk(
        { equity: eq, peakEquity: peak, dayStartEquity: dayStart, openPositions: positions.size, killLatched },
        cfg.risk,
      );
    }
    equity.push({ t: T + CANDLE_MS, equity: markEquity() });
  }
  // close whatever is still open at the last price
  for (const p of [...positions.values()]) close(p, lastClose.get(p.symbol)!, timeline.at(-1)! + CANDLE_MS, "end of test");
  const finalEquity = cash;
  return { trades, equity, startEquity, finalEquity, maxDrawdownPct: maxDd, signals, killed: killLatched, holdReasons };
}

export interface Metrics {
  trades: number;
  winRate: number;
  avgR: number;
  profitFactor: number;
  returnPct: number;
  maxDrawdownPct: number;
  sharpeDaily: number;
  avgPWin: number;
}

export function metrics(r: SimResult): Metrics {
  const t = r.trades;
  const wins = t.filter((x) => x.pnl > 0);
  const gw = wins.reduce((s, x) => s + x.pnl, 0);
  const gl = -t.filter((x) => x.pnl <= 0).reduce((s, x) => s + x.pnl, 0);
  const daily = new Map<number, number>();
  for (const e of r.equity) daily.set(Math.floor(e.t / 86_400_000), e.equity);
  const de = [...daily.values()];
  const rets = de.slice(1).map((v, i) => v / de[i]! - 1);
  const m = rets.reduce((s, x) => s + x, 0) / (rets.length || 1);
  const sd = Math.sqrt(rets.reduce((s, x) => s + (x - m) ** 2, 0) / (rets.length || 1));
  return {
    trades: t.length,
    winRate: t.length ? wins.length / t.length : 0,
    avgR: t.length ? t.reduce((s, x) => s + x.r, 0) / t.length : 0,
    profitFactor: gl > 0 ? gw / gl : gw > 0 ? Infinity : 0,
    returnPct: (r.finalEquity / r.startEquity - 1) * 100,
    maxDrawdownPct: r.maxDrawdownPct,
    sharpeDaily: sd > 0 ? (m / sd) * Math.sqrt(365) : 0,
    avgPWin: t.length ? t.reduce((s, x) => s + x.pWin, 0) / t.length : 0,
  };
}
