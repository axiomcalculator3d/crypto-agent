import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";

export const RiskConfig = z.object({
  /** Max % of equity lost if a trade's stop is hit. */
  riskPerTradePct: z.number().gt(0).max(2).default(1),
  maxLeverage: z.number().min(1).max(5).default(3),
  maxPositions: z.number().int().min(1).max(10).default(3),
  /** Loss since 00:00 UTC that halts new entries for the day. */
  dailyLossPct: z.number().gt(0).max(10).default(3),
  /** Drawdown from peak equity that triggers the kill switch. */
  maxDrawdownPct: z.number().gt(0).max(30).default(10),
  nearLimitFrac: z.number().gt(0).lt(1).default(0.7),
  reduceFrac: z.number().gt(0).lt(1).default(0.9),
  /** Fixed risk per trade until the model has enough out-of-sample signals. */
  minRiskPct: z.number().gt(0).max(1).default(0.25),
});

export const StrategyConfig = z.object({
  timeframe: z.literal("15m").default("15m"),
  atrPeriod: z.number().int().min(2).default(14),
  /** Stop distance in ATRs. */
  slAtr: z.number().gt(0).default(1.5),
  /** Reward-to-risk ratio b (TP distance = rr * stop distance). */
  rr: z.number().gt(0).default(2),
  /** Max holding period in candles (32 x 15m = 8h); also the label horizon. */
  horizon: z.number().int().min(1).default(32),
  minSetupQuality: z.number().min(0).max(3).default(2),
  /** Direction confidence threshold, Jev-style: (p_max - 1/3) / (2/3). */
  minDirectionConfidence: z.number().min(0).lt(1).default(0.8),
  toxicThreshold: z.number().gt(0).lt(1).default(0.5),
  kellyFraction: z.number().gt(0).max(1).default(0.25),
  minOosSignals: z.number().int().min(0).default(200),
  staleCandles: z.number().int().min(1).default(2),
  /** Costs used by the backtest and paper-sim. */
  takerFeePct: z.number().min(0).default(0.05),
  slippagePct: z.number().min(0).default(0.02),
});

export const Config = z.object({
  risk: RiskConfig.default(RiskConfig.parse({})),
  strategy: StrategyConfig.default(StrategyConfig.parse({})),
});

export type Config = z.infer<typeof Config>;
export type RiskConfig = z.infer<typeof RiskConfig>;
export type StrategyConfig = z.infer<typeof StrategyConfig>;

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export function loadConfig(overrides: DeepPartial<Config> = {}): Config {
  return Config.parse({
    risk: { ...(overrides.risk ?? {}) },
    strategy: { ...(overrides.strategy ?? {}) },
  });
}

/** Loads config/agent.json if present (written by the backtest, editable by the operator). */
export function loadConfigFile(path = "config/agent.json"): Config {
  if (!existsSync(path)) return loadConfig();
  return loadConfig(JSON.parse(readFileSync(path, "utf8")) as DeepPartial<Config>);
}

/** Direction confidence threshold expressed as the top probability among 3 options. */
export function confidenceToProb(conf: number, nOptions = 3): number {
  return conf * (1 - 1 / nOptions) + 1 / nOptions;
}
