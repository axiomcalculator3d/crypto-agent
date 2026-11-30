import type { Candle, FundingPoint, Side } from "../types.ts";

export interface MarketRules {
  step: number;
  minQty: number;
  minNotional: number;
  tick: number;
}

export interface ExPosition {
  symbol: string;
  side: Side;
  qty: number;
  entry: number;
}

export interface Fill {
  price: number;
  qty: number;
}

/** Everything the loop needs from an exchange. Implementations: paper-sim, Binance (demo/live), and test fakes. */
export interface Exchange {
  readonly name: string;
  /** Prepares each symbol; returns the ones this exchange can actually trade (others are skipped, not fatal). */
  init(symbols: string[], leverage: number): Promise<{ ok: string[]; skipped: { symbol: string; reason: string }[] }>;
  closedCandles(symbol: string, limit: number): Promise<Candle[]>;
  funding(symbol: string, since: number): Promise<FundingPoint[]>;
  equity(): Promise<number>;
  positions(): Promise<ExPosition[]>;
  rules(symbol: string): Promise<MarketRules>;
  protection(symbol: string): Promise<{ stop: boolean; tp: boolean }>;
  marketOrder(symbol: string, side: "buy" | "sell", qty: number, clientId: string, reduceOnly: boolean): Promise<Fill>;
  placeStop(symbol: string, posSide: Side, price: number, clientId: string): Promise<void>;
  placeTakeProfit(symbol: string, posSide: Side, price: number, clientId: string): Promise<void>;
  cancelProtection(symbol: string): Promise<void>;
  /**
   * Real exit of a position the exchange closed by itself (stop/target): volume-weighted fill
   * price of the closing fills since `since` (ms) and the net P&L including fees, if known.
   */
  exitFill?(symbol: string, side: Side, since: number): Promise<{ price: number; ts: number; pnl: number | null } | null>;
  /** Simulated exchanges process stops/targets/funding up to the latest candles here. */
  settle?(symbol: string, candles: Candle[], funding: FundingPoint[]): Promise<{ closed: { side: Side; qty: number; price: number; reason: string; ts: number }[] }>;
}

export const roundStep = (x: number, step: number) => Number((Math.floor(x / step + 1e-9) * step).toFixed(10));
export const roundTick = (x: number, tick: number) => Number((Math.round(x / tick) * tick).toFixed(10));
