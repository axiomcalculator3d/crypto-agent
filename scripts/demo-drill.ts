/**
 * Drill on Binance Demo Trading (fake money): exercises the agent's real cycle end to end.
 * Cycle 1 uses a FORCED long signal on BTCUSDT (p=0.95, uncalibrated => minimum 0.25% risk)
 * so it goes through the real gate, sizing, entry, stop and target. Every later cycle uses
 * the real model and the real rules to manage the exit (stop/target on the exchange, time
 * stop after 8h, opposite signal, risk). Ends when the position is closed.
 * Separate journal: state/journal-drill.sqlite. Run: npm run demo-drill
 */
import { readFileSync } from "node:fs";
import { loadConfigFile } from "../src/config.ts";
import { BinanceExchange } from "../src/exchange/binance.ts";
import { Journal } from "../src/journal/journal.ts";
import { runCycle } from "../src/loop/cycle.ts";
import type { ReflexModel } from "../src/reflex/reflex.ts";
import { CANDLE_MS } from "../src/types.ts";

const SYMBOL = "BTCUSDT";
const MAX_CYCLES = 40; // time stop is 32 candles; this is a safety net
const key = process.env.BINANCE_DEMO_API_KEY;
const secret = process.env.BINANCE_DEMO_API_SECRET;
if (!key || !secret) throw new Error("faltam as chaves do demo no .env");

const ts = () => new Date().toISOString().slice(11, 19);
const log = (level: string, msg: string) => console.log(`${ts()} [${level}] ${msg}`);
const cfg = loadConfigFile();
const realModel = JSON.parse(readFileSync("models/reflex.json", "utf8")) as ReflexModel;
const forced: ReflexModel = {
  ...realModel,
  calibration: { long: { xs: [1], ys: [0.95] }, short: { xs: [1], ys: [0.01] } },
  oosSignals: 0,
};
const drillCfg = { ...cfg, strategy: { ...cfg.strategy, minSetupQuality: 0 } };

const ex = new BinanceExchange("demo", key, secret);
const j = new Journal("state/journal-drill.sqlite");
const { ok } = await ex.init([SYMBOL], cfg.risk.maxLeverage);
if (!ok.includes(SYMBOL)) throw new Error(`${SYMBOL} indisponível no demo`);
if ((await ex.positions()).some((p) => p.symbol === SYMBOL) || j.findOpenTrade(SYMBOL)) {
  throw new Error(`já existe posição/trade aberto em ${SYMBOL}; feche no site demo antes`);
}

console.log(`${ts()} EXERCÍCIO no Binance Demo — ciclo 1 com sinal forçado (long ${SYMBOL})`);
const r1 = await runCycle({ ex, journal: j, model: forced, cfg: drillCfg, symbols: [SYMBOL], now: Date.now, log });
for (const d of r1.decisions) console.log(`${ts()} ciclo 1: ${d.action} ${d.symbol} — ${d.detail}`);
const t = j.findOpenTrade(SYMBOL);
if (!t) {
  console.log(`${ts()} nenhuma posição aberta; o gate ou o risco bloqueou (motivo acima). Fim do exercício.`);
  process.exit(0);
}
const prot = await ex.protection(SYMBOL);
console.log(
  `${ts()} POSIÇÃO ABERTA: ${t.side} ${t.qty} @ ${t.entry} | stop ${t.stop.toFixed(1)} | alvo ${t.tp.toFixed(1)} | ` +
    `risco ${((t.qty * Math.abs(t.entry - t.stop) * 100) / r1.equity).toFixed(2)}% | proteção na exchange ${JSON.stringify(prot)}`,
);
console.log(`${ts()} a partir de agora o modelo e as regras reais gerenciam a saída (stop/alvo, 8 h, sinal oposto, risco)`);

for (let k = 2; k <= MAX_CYCLES; k++) {
  const now = Date.now();
  const next = (Math.floor(now / CANDLE_MS) + 1) * CANDLE_MS + 5_000;
  await new Promise((r) => setTimeout(r, next - now));
  const r = await runCycle({ ex, journal: j, model: realModel, cfg, symbols: [SYMBOL], now: Date.now, log });
  const d = r.decisions.map((x) => `${x.action}: ${x.detail}`).join(" | ");
  const open = j.findOpenTrade(SYMBOL);
  const pos = (await ex.positions()).find((p) => p.symbol === SYMBOL);
  console.log(`${ts()} ciclo ${k}: equity ${r.equity.toFixed(2)} | ${d}${pos ? ` | aberta, PnL não realizado ${((pos.side === "long" ? 1 : -1) * pos.qty * ((await ex.closedCandles(SYMBOL, 2)).at(-1)!.c - pos.entry)).toFixed(2)}` : ""}`);
  if (!open && !pos) {
    const c = j.closedTradesSince(0).at(-1)!;
    console.log(`${ts()} POSIÇÃO FECHADA: motivo "${c.reason}", P&L ${c.pnl.toFixed(2)} USDT (fictício). Exercício concluído.`);
    process.exit(0);
  }
}
console.log(`${ts()} limite de ${MAX_CYCLES} ciclos atingido com posição aberta; feche no site demo e confira.`);
process.exit(1);
