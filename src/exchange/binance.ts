import ccxt from "ccxt";
import type { Candle, FundingPoint, Side } from "../types.ts";
import { CANDLE_MS } from "../types.ts";
import { type Exchange, type ExPosition, type Fill, type MarketRules, roundTick } from "./Exchange.ts";

type Ccxt = InstanceType<typeof ccxt.binanceusdm>;

/**
 * Binance USD-M futures via ccxt, in Demo Trading (demo-fapi.binance.com) or live.
 * Stops and targets are Algo orders (POST /fapi/v1/algoOrder, required since 2025-12-09),
 * closePosition=true, triggered on mark price. One-way position mode is assumed.
 *
 * NOT YET VERIFIED against the exchange: needs demo keys (see RUN.md, "modo demo").
 */
export class BinanceExchange implements Exchange {
  readonly name: string;
  private ex: Ccxt;
  private idToSymbol = new Map<string, string>();

  constructor(mode: "demo" | "live", apiKey: string, secret: string) {
    this.name = `binance-${mode}`;
    this.ex = new ccxt.binanceusdm({ apiKey, secret, enableRateLimit: true, options: { defaultType: "future" } });
    if (mode === "demo") this.ex.enableDemoTrading(true);
  }

  private sym(id: string): string {
    const s = this.idToSymbol.get(id);
    if (!s) throw new Error(`unknown market ${id}`);
    return s;
  }

  async init(symbols: string[], leverage: number) {
    await this.ex.loadMarkets();
    for (const m of Object.values(this.ex.markets ?? {})) if (m?.id && m.swap && m.linear) this.idToSymbol.set(m.id, m.symbol);
    const host = String((this.ex.urls as { api?: { fapiPrivate?: string } }).api?.fapiPrivate ?? "");
    if (this.name === "binance-demo" && !host.includes("demo")) throw new Error(`demo mode but API host is ${host}`);
    if (this.name === "binance-live") {
      // refuse keys that can withdraw
      const r = (await (this.ex as unknown as { sapiGetAccountApiRestrictions(): Promise<{ enableWithdrawals: boolean }> }).sapiGetAccountApiRestrictions());
      if (r.enableWithdrawals) throw new Error("a chave da API tem permissão de saque; crie uma chave só com trading de futuros");
    }
    const ok: string[] = [];
    const skipped: { symbol: string; reason: string }[] = [];
    for (const id of symbols) {
      if (!this.idToSymbol.has(id)) {
        skipped.push({ symbol: id, reason: `não listado em ${this.name}` });
        continue;
      }
      const s = this.sym(id);
      try {
        try {
          await this.ex.setMarginMode("isolated", s);
        } catch (e) {
          if (!String(e).includes("No need to change")) throw e;
        }
        await this.ex.setLeverage(leverage, s);
        ok.push(id);
      } catch (e) {
        skipped.push({ symbol: id, reason: `configuração falhou: ${(e as Error).message.slice(0, 120)}` });
      }
    }
    return { ok, skipped };
  }

  async closedCandles(symbol: string, limit: number): Promise<Candle[]> {
    const rows = await this.ex.fetchOHLCV(this.sym(symbol), "15m", undefined, Math.min(limit + 1, 1500));
    const now = Date.now();
    return rows
      .filter((r) => Number(r[0]) + CANDLE_MS <= now)
      .map((r) => ({ t: Number(r[0]), o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]), v: Number(r[5]) }));
  }

  async funding(symbol: string, since: number): Promise<FundingPoint[]> {
    const rows = await this.ex.fetchFundingRateHistory(this.sym(symbol), since, 1000);
    return rows.map((r) => ({ t: Number(r.timestamp), rate: Number(r.fundingRate) }));
  }

  async equity(): Promise<number> {
    const b = await this.ex.fetchBalance();
    const info = b.info as { totalMarginBalance?: string };
    const v = Number(info.totalMarginBalance ?? (b.total as unknown as Record<string, number>).USDT);
    if (!Number.isFinite(v)) throw new Error("could not read account equity");
    return v;
  }

  async positions(): Promise<ExPosition[]> {
    const ps = await this.ex.fetchPositions();
    return ps
      .filter((p) => Math.abs(Number(p.contracts ?? 0)) > 0)
      .map((p) => ({
        symbol: String((p.info as { symbol: string }).symbol),
        side: p.side === "short" ? "short" : "long",
        qty: Math.abs(Number(p.contracts)) * Number(p.contractSize ?? 1),
        entry: Number(p.entryPrice),
      }));
  }

  async rules(symbol: string): Promise<MarketRules> {
    const m = this.ex.market(this.sym(symbol));
    return {
      step: Number(m.precision.amount ?? 0.001),
      minQty: Number(m.limits.amount?.min ?? 0),
      minNotional: Number(m.limits.cost?.min ?? 5),
      tick: Number(m.precision.price ?? 0.01),
    };
  }

  private async openAlgo(symbol: string): Promise<{ orderType?: string; type?: string }[]> {
    const r = await (this.ex as unknown as { fapiPrivateGetOpenAlgoOrders(p: object): Promise<unknown> }).fapiPrivateGetOpenAlgoOrders({ symbol });
    return (Array.isArray(r) ? r : ((r as { orders?: unknown[] }).orders ?? [])) as { orderType?: string; type?: string }[];
  }

  async protection(symbol: string) {
    const os = await this.openAlgo(symbol);
    const types = os.map((o) => String(o.orderType ?? o.type ?? ""));
    return { stop: types.some((t) => t.startsWith("STOP")), tp: types.some((t) => t.startsWith("TAKE_PROFIT")) };
  }

  async marketOrder(symbol: string, side: "buy" | "sell", qty: number, clientId: string, reduceOnly: boolean): Promise<Fill> {
    const s = this.sym(symbol);
    const o = await this.ex.createOrder(s, "market", side, Number(this.ex.amountToPrecision(s, qty)), undefined, {
      newClientOrderId: clientId,
      reduceOnly,
    });
    let price = Number(o.average ?? o.price);
    let filled = Number(o.filled ?? qty);
    if (!Number.isFinite(price) || price <= 0) {
      const f = await this.ex.fetchOrder(String(o.id), s);
      price = Number(f.average ?? f.price);
      filled = Number(f.filled ?? filled);
    }
    return { price, qty: filled };
  }

  private async algo(symbol: string, posSide: Side, type: "STOP_MARKET" | "TAKE_PROFIT_MARKET", price: number, clientId: string) {
    const r = await this.rules(symbol);
    await (this.ex as unknown as { fapiPrivatePostAlgoOrder(p: object): Promise<unknown> }).fapiPrivatePostAlgoOrder({
      algoType: "CONDITIONAL",
      symbol,
      side: posSide === "long" ? "SELL" : "BUY",
      type,
      triggerPrice: String(roundTick(price, r.tick)),
      closePosition: "true",
      workingType: "MARK_PRICE",
      clientAlgoId: clientId.slice(0, 36),
    });
  }

  placeStop = (symbol: string, posSide: Side, price: number, clientId: string) => this.algo(symbol, posSide, "STOP_MARKET", price, clientId);
  placeTakeProfit = (symbol: string, posSide: Side, price: number, clientId: string) =>
    this.algo(symbol, posSide, "TAKE_PROFIT_MARKET", price, clientId);

  async exitFill(symbol: string, side: Side, since: number) {
    const trades = await this.ex.fetchMyTrades(this.sym(symbol), since);
    const closing = trades.filter((t) => t.side === (side === "long" ? "sell" : "buy"));
    if (closing.length === 0) return null;
    const qty = closing.reduce((s, t) => s + Number(t.amount), 0);
    const price = closing.reduce((s, t) => s + Number(t.amount) * Number(t.price), 0) / qty;
    // realizedPnl from Binance excludes fees; subtract the fees of every fill in the trade
    const realized = closing.reduce((s, t) => s + Number((t.info as { realizedPnl?: string }).realizedPnl ?? 0), 0);
    const fees = trades.reduce((s, t) => s + Number(t.fee?.cost ?? 0), 0);
    return { price, ts: Number(closing.at(-1)!.timestamp), pnl: realized - fees };
  }

  async cancelProtection(symbol: string): Promise<void> {
    await (this.ex as unknown as { fapiPrivateDeleteAlgoOpenOrders(p: object): Promise<unknown> }).fapiPrivateDeleteAlgoOpenOrders({ symbol });
  }
}
