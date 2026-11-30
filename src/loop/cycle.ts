import type { Config } from "../config.ts";
import { decide } from "../decision/gate.ts";
import { positionSize } from "../decision/sizing.ts";
import type { Exchange, ExPosition } from "../exchange/Exchange.ts";
import { computeFeatures, type FeatureRow, WARMUP } from "../features/features.ts";
import type { Journal } from "../journal/journal.ts";
import { judge, type ReflexModel } from "../reflex/reflex.ts";
import { assessRisk, type RiskState } from "../risk/riskLayer.ts";
import type { Candle, FundingPoint, Side } from "../types.ts";
import { CANDLE_MS } from "../types.ts";

export type Log = (level: "info" | "warn" | "error", msg: string) => void;

export interface CycleDeps {
  ex: Exchange;
  journal: Journal;
  model: ReflexModel;
  cfg: Config;
  symbols: string[];
  now: () => number;
  log: Log;
}

export interface CycleResult {
  ts: number;
  equity: number;
  risk: RiskState;
  decisions: { symbol: string; action: string; detail: string }[];
}

const DAY = 86_400_000;

export const clientIdFor = (symbol: string, candleT: number, side: Side) =>
  `a${Math.floor(candleT / 1000).toString(36)}${side[0]}${symbol}`.slice(0, 36);

async function retry<T>(n: number, fn: () => Promise<T>): Promise<T> {
  let last: unknown;
  for (let i = 0; i < n; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

/** One pass at a candle close. Every money rule is in pure functions; this only wires them to I/O. */
export async function runCycle(d: CycleDeps): Promise<CycleResult> {
  const { ex, journal: j, model, cfg, log } = d;
  const s = cfg.strategy;
  const now = d.now();
  const lastClosed = Math.floor(now / CANDLE_MS) * CANDLE_MS - CANDLE_MS;
  const decisions: CycleResult["decisions"] = [];
  const note = (symbol: string, action: string, detail: string) => decisions.push({ symbol, action, detail });
  const warn = (msg: string) => {
    log("warn", msg);
    j.event(now, "warn", msg);
  };
  const fail = (msg: string) => {
    log("error", msg);
    j.event(now, "error", msg);
  };

  // 1. market data, stale check, simulated settlement
  const data = new Map<string, { candles: Candle[]; funding: FundingPoint[]; f: FeatureRow | null }>();
  for (const sym of d.symbols) {
    try {
      // 1499 candles (one request) so EMA200 and the 7-day ATR mean match the backtest's long history
      const candles = await ex.closedCandles(sym, Math.max(WARMUP + 120, 1499));
      const funding = await ex.funding(sym, now - 31 * DAY);
      const last = candles.at(-1);
      if (!last || last.t < lastClosed - (s.staleCandles - 1) * CANDLE_MS) {
        note(sym, "hold", `stale data (last candle ${last ? new Date(last.t).toISOString() : "none"})`);
        continue;
      }
      if (ex.settle) {
        const { closed } = await ex.settle(sym, candles, funding);
        for (const c of closed) {
          const t = j.findOpenTrade(sym);
          if (t) j.closeTrade(t.id, c.price, c.ts, (t.side === "long" ? 1 : -1) * t.qty * (c.price - t.entry), c.reason);
          note(sym, "closed", `${c.reason} at ${c.price}`);
        }
      }
      data.set(sym, { candles, funding, f: computeFeatures(candles, funding).at(-1) ?? null });
    } catch (e) {
      note(sym, "hold", `data error: ${(e as Error).message}`);
      warn(`data error on ${sym}: ${(e as Error).message}`);
    }
  }

  // 2. account and risk
  let positions = await ex.positions();
  const equity = await ex.equity();
  const day = Math.floor(now / DAY);
  if (j.get("day", -1) !== day) {
    j.set("day", day);
    j.set("dayStartEquity", equity);
  }
  const peak = Math.max(j.get("peakEquity", equity), equity);
  j.set("peakEquity", peak);
  const account = () => ({
    equity,
    peakEquity: peak,
    dayStartEquity: j.get("dayStartEquity", equity),
    openPositions: positions.length,
    killLatched: j.get("killLatched", false),
  });
  let risk = assessRisk(account(), cfg.risk);
  if (risk.latchKill) {
    j.set("killLatched", true);
    fail(`KILL SWITCH: ${risk.reasons.join("; ")}. Só o operador reseta (npm run reset-kill).`);
  }
  j.equity(now, equity);

  const closePosition = async (p: ExPosition, reason: string, price?: number) => {
    try {
      await ex.cancelProtection(p.symbol);
    } catch (e) {
      warn(`cancel protection failed on ${p.symbol}: ${(e as Error).message}`);
    }
    const fill = await retry(2, () =>
      ex.marketOrder(p.symbol, p.side === "long" ? "sell" : "buy", p.qty, `x${Math.floor(now / 1000).toString(36)}${p.symbol}`.slice(0, 36), true),
    );
    const t = j.findOpenTrade(p.symbol);
    const exit = fill.price ?? price;
    if (t) j.closeTrade(t.id, exit, now, (t.side === "long" ? 1 : -1) * t.qty * (exit - t.entry), reason);
    positions = positions.filter((x) => x.symbol !== p.symbol);
    note(p.symbol, "exit", reason);
  };

  // 3. reconcile: journal vs exchange, every position must have a stop and a target
  for (const p of positions) {
    let t = j.findOpenTrade(p.symbol);
    if (!t) {
      const atr = data.get(p.symbol)?.f?.atr ?? p.entry * 0.01;
      const dist = s.slAtr * atr;
      const dir = p.side === "long" ? 1 : -1;
      j.openTrade({ symbol: p.symbol, side: p.side, qty: p.qty, entry: p.entry, entryTs: now, stop: p.entry - dir * dist, tp: p.entry + dir * s.rr * dist, pWin: NaN });
      t = j.findOpenTrade(p.symbol)!;
      warn(`posição em ${p.symbol} não estava no journal; adotada com stop ${t.stop}`);
    }
    try {
      const prot = await ex.protection(p.symbol);
      if (!prot.stop || !prot.tp) {
        // replace both rather than adding one: if protection() ever misreads the exchange,
        // this cannot pile up duplicate conditional orders
        warn(`${p.symbol} sem ${!prot.stop ? "stop" : "alvo"} na exchange; recolocando stop e alvo`);
        await ex.cancelProtection(p.symbol);
        const tag = Math.floor(now / 1000).toString(36);
        await retry(2, () => ex.placeStop(p.symbol, p.side, t.stop, `s${tag}${p.symbol}`.slice(0, 36)));
        await retry(2, () => ex.placeTakeProfit(p.symbol, p.side, t.tp, `t${tag}${p.symbol}`.slice(0, 36)));
      }
    } catch (e) {
      fail(`não consegui proteger ${p.symbol} (${(e as Error).message}); fechando a posição`);
      await closePosition(p, "protection failed (reconcile)");
    }
  }
  for (const sym of d.symbols) {
    const t = j.findOpenTrade(sym);
    if (t && !positions.some((p) => p.symbol === sym)) {
      // prefer the exchange's real fills; fall back to the last close only if they are unavailable
      let fill: { price: number; ts: number; pnl: number | null } | null = null;
      try {
        fill = ex.exitFill ? await ex.exitFill(sym, t.side, t.entryTs - CANDLE_MS) : null;
      } catch (e) {
        warn(`não consegui ler a saída real de ${sym}: ${(e as Error).message}`);
      }
      const px = fill?.price ?? data.get(sym)?.candles.at(-1)?.c ?? t.entry;
      const pnl = fill?.pnl ?? (t.side === "long" ? 1 : -1) * t.qty * (px - t.entry);
      j.closeTrade(t.id, px, fill?.ts ?? now, pnl, fill ? "closed on exchange (stop/target)" : "closed on exchange (preço estimado)");
      note(sym, "closed", `closed on exchange @ ${px}`);
    }
  }

  // 4. kill switch: flatten everything
  if (risk.state === "kill") {
    for (const p of [...positions]) {
      try {
        await closePosition(p, "risk kill");
      } catch (e) {
        fail(`KILL: falha ao fechar ${p.symbol}: ${(e as Error).message}`);
      }
    }
    return { ts: now, equity, risk: risk.state, decisions };
  }

  // 5. one verdict and one decision per symbol
  const calibrated = model.oosSignals >= s.minOosSignals;
  for (const sym of [...d.symbols].sort()) {
    const x = data.get(sym);
    if (!x) continue;
    if (!x.f) {
      note(sym, "hold", "not enough history for features");
      continue;
    }
    const f = x.f;
    const last = x.candles.at(-1)!;
    const verdict = judge(model, f, cfg);
    const pos = positions.find((p) => p.symbol === sym) ?? null;
    const t = j.findOpenTrade(sym);
    const barsHeld = t ? Math.floor((last.t + CANDLE_MS - t.entryTs) / CANDLE_MS) : 0;
    risk = assessRisk(account(), cfg.risk);
    const dec = decide(
      { verdict, risk: { state: risk.state, canOpen: risk.canOpen }, position: pos ? { side: pos.side, barsHeld } : null, inWatchlist: true },
      s,
    );
    const reasons = dec.action === "hold" ? dec.reasons : dec.action === "exit" ? [dec.reason] : [`enter ${dec.side} p=${dec.pWin.toFixed(3)}`];
    j.verdict(last.t, sym, f.close, f.atr, verdict, dec.action, reasons);

    if (dec.action === "hold") {
      note(sym, "hold", reasons.join("; "));
      continue;
    }
    if (dec.action === "exit") {
      try {
        await closePosition(pos!, dec.reason);
      } catch (e) {
        fail(`exit failed on ${sym}: ${(e as Error).message}`);
      }
      continue;
    }

    const side = dec.side;
    const clientId = clientIdFor(sym, last.t, side);
    if (j.hasOrder(clientId)) {
      note(sym, "hold", "entry for this candle already sent");
      continue;
    }
    const rules = await ex.rules(sym);
    const dist = s.slAtr * f.atr;
    const refStop = side === "long" ? f.close - dist : f.close + dist;
    const size = positionSize(
      { equity, entry: f.close, stop: refStop, pWin: dec.pWin, rr: s.rr, calibrated, step: rules.step, minQty: rules.minQty, minNotional: rules.minNotional },
      cfg,
    );
    if (size.qty <= 0) {
      note(sym, "hold", `size 0: ${size.reason}`);
      continue;
    }
    // record intent before sending, so a crash mid-send cannot cause a duplicate on restart
    j.order({ clientId, ts: now, symbol: sym, kind: "entry", side, qty: size.qty, status: "sending" });
    let fill;
    try {
      fill = await ex.marketOrder(sym, side === "long" ? "buy" : "sell", size.qty, clientId, false);
    } catch (e) {
      j.order({ clientId, ts: now, symbol: sym, kind: "entry", side, qty: size.qty, status: "failed", detail: (e as Error).message });
      fail(`entry failed on ${sym}: ${(e as Error).message}`);
      continue;
    }
    j.order({ clientId, ts: now, symbol: sym, kind: "entry", side, qty: fill.qty, price: fill.price, status: "filled" });
    const dir = side === "long" ? 1 : -1;
    const stop = fill.price - dir * dist;
    const tp = fill.price + dir * s.rr * dist;
    const tradeId = j.openTrade({ symbol: sym, side, qty: fill.qty, entry: fill.price, entryTs: last.t + CANDLE_MS, stop, tp, pWin: dec.pWin });
    positions = [...positions, { symbol: sym, side, qty: fill.qty, entry: fill.price }];
    try {
      await retry(2, () => ex.placeStop(sym, side, stop, `s${tradeId}${clientId}`.slice(0, 36)));
      await retry(2, () => ex.placeTakeProfit(sym, side, tp, `t${tradeId}${clientId}`.slice(0, 36)));
      note(sym, "enter", `${side} ${fill.qty} @ ${fill.price} stop ${stop.toFixed(6)} tp ${tp.toFixed(6)} risk ${size.riskPct.toFixed(2)}%`);
      log("info", `ENTRADA ${sym} ${side} ${fill.qty} @ ${fill.price}`);
    } catch (e) {
      fail(`stop/target failed on ${sym} (${(e as Error).message}); closing the position`);
      try {
        await closePosition(positions.find((p) => p.symbol === sym)!, "protection failed");
      } catch (e2) {
        fail(`CRÍTICO: posição sem stop em ${sym} e o fechamento falhou: ${(e2 as Error).message}`);
      }
    }
  }
  return { ts: now, equity, risk: risk.state, decisions };
}
