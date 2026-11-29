/**
 * Phase 5 backtest: walk-forward over cached Binance history, calibration report,
 * honest threshold selection (pick on the first half of out-of-sample, report on
 * the second half), then trains the live model on the most recent window.
 *
 * Run: npm run fetch && npm run backtest
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { type Metrics, metrics, simulate, type SimAsset, type VerdictFn } from "../src/backtest/simulator.ts";
import { buildSamples, calibrationReport, walkForward } from "../src/backtest/walkForward.ts";
import { type Config, confidenceToProb, loadConfig } from "../src/config.ts";
import { decide } from "../src/decision/gate.ts";
import type { History } from "../src/data/binance.ts";
import { computeFeatures } from "../src/features/features.ts";
import { trainReflex } from "../src/reflex/reflex.ts";
import { CANDLE_MS } from "../src/types.ts";

const SYMBOLS = (process.env.SYMBOLS ?? "BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,DOGEUSDT,ADAUSDT,LINKUSDT").split(",");
const TRAIN_DAYS = 180;
const TEST_DAYS = 30;
const STRIDE = 2;
const ITERS = 200;
const SWEEP = [0.8, 0.6, 0.4, 0.3, 0.2, 0.15, 0.1, 0.05];
const MIN_TRADES_TO_SELECT = 30;

const t0 = Date.now();
const log = (m: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);

const assets: SimAsset[] = SYMBOLS.filter((s) => existsSync(`data/${s}-15m.json`)).map((s) => {
  const h = JSON.parse(readFileSync(`data/${s}-15m.json`, "utf8")) as History;
  return { symbol: s, candles: h.candles, funding: h.funding, features: computeFeatures(h.candles, h.funding) };
});
if (assets.length === 0) throw new Error("no cached data; run npm run fetch first");
log(`loaded ${assets.map((a) => `${a.symbol}(${a.candles.length})`).join(" ")}`);

const base = loadConfig();
const wf = walkForward(assets, base, { trainDays: TRAIN_DAYS, testDays: TEST_DAYS, stride: STRIDE, train: { iters: ITERS } });
log(`walk-forward: ${wf.folds.length} folds of ${TEST_DAYS}d, train ${TRAIN_DAYS}d`);

const calLong = calibrationReport(wf.oos.map((p) => ({ p: p.pLong, y: Number(p.y === "long") })));
const calShort = calibrationReport(wf.oos.map((p) => ({ p: p.pShort, y: Number(p.y === "short") })));

const testStart = wf.folds[0]!.testStart;
const testEnd = wf.folds.at(-1)!.testEnd;
const mid = testStart + Math.floor((testEnd - testStart) / 2 / 86_400_000) * 86_400_000;

/** Same verdicts, but the Kelly "calibrated" flag recomputed for this config's own signal count. */
function verdictsFor(cfg: Config): VerdictFn {
  const calibratedFrom = new Map<number, boolean>();
  let cum = 0;
  for (const f of wf.folds) {
    calibratedFrom.set(f.testStart, cum >= cfg.strategy.minOosSignals);
    for (const a of assets)
      a.candles.forEach((c, i) => {
        if (c.t < f.testStart || c.t >= f.testEnd) return;
        const v = wf.verdictFn(a.symbol, i);
        if (v && decide({ verdict: v.verdict, risk: { state: "safe", canOpen: true }, position: null, inWatchlist: true }, cfg.strategy).action === "enter") cum++;
      });
  }
  return (symbol, i) => {
    const v = wf.verdictFn(symbol, i);
    if (!v) return null;
    const a = assets.find((x) => x.symbol === symbol)!;
    const t = a.candles[i]!.t;
    const fold = wf.folds.find((f) => t >= f.testStart && t < f.testEnd)!;
    return { verdict: v.verdict, calibrated: calibratedFrom.get(fold.testStart)! };
  };
}

const score = (m: Metrics) => (m.trades === 0 ? -Infinity : (m.avgR * m.trades) / Math.sqrt(m.trades));
type Row = { conf: number; sel: Metrics; evalM: Metrics; full: Metrics; killedSel: boolean; killedEval: boolean };
const rows: Row[] = [];
for (const conf of SWEEP) {
  const cfg = loadConfig({ strategy: { minDirectionConfidence: conf } });
  const vf = verdictsFor(cfg);
  const sel = simulate(assets, vf, cfg, { startT: testStart, endT: mid });
  const ev = simulate(assets, vf, cfg, { startT: mid, endT: testEnd });
  const full = simulate(assets, vf, cfg, { startT: testStart, endT: testEnd });
  rows.push({ conf, sel: metrics(sel), evalM: metrics(ev), full: metrics(full), killedSel: sel.killed, killedEval: ev.killed });
  log(`conf>${conf}: sel ${metrics(sel).trades} trades avgR ${metrics(sel).avgR.toFixed(3)} | eval ${metrics(ev).trades} trades avgR ${metrics(ev).avgR.toFixed(3)} ret ${metrics(ev).returnPct.toFixed(2)}%`);
}
const eligible = rows.filter((r) => r.sel.trades >= MIN_TRADES_TO_SELECT && r.sel.avgR > 0);
const chosen = eligible.sort((a, b) => score(b.sel) - score(a.sel))[0] ?? null;
const chosenConf = chosen?.conf ?? 0.8;
const userRule = rows.find((r) => r.conf === 0.8)!;

// Final live model: most recent TRAIN_DAYS of samples.
const cfgFinal = loadConfig({ strategy: { minDirectionConfidence: chosenConf } });
const purgeMs = (cfgFinal.strategy.horizon + 1) * CANDLE_MS;
const all = buildSamples(assets, cfgFinal);
const lastT = all.at(-1)!.t;
const recent = all.filter((s, k) => s.t >= lastT - TRAIN_DAYS * 86_400_000 && k % STRIDE === 0);
const live = trainReflex(recent, cfgFinal, { iters: ITERS }, purgeMs);
const chosenRow = rows.find((r) => r.conf === chosenConf)!;
// Kelly unlocks only if the chosen rule produced enough out-of-sample signals AND had positive expectancy.
const oosTrades = chosenRow.full.trades;
live.oosSignals = chosenRow.full.avgR > 0 ? oosTrades : 0;
mkdirSync("models", { recursive: true });
mkdirSync("config", { recursive: true });
mkdirSync("reports", { recursive: true });
writeFileSync("models/reflex.json", JSON.stringify(live));
const edge = chosen !== null && chosen.evalM.avgR > 0 && chosen.evalM.trades >= 20;
// Thresholds never change without the operator (SPEC §9): the first run creates the config,
// later runs only write a proposal next to it.
const proposal = JSON.stringify({ strategy: { minDirectionConfidence: chosenConf } }, null, 2) + "\n";
const currentConf = existsSync("config/agent.json")
  ? (JSON.parse(readFileSync("config/agent.json", "utf8")) as { strategy?: { minDirectionConfidence?: number } }).strategy?.minDirectionConfidence ?? 0.8
  : null;
if (currentConf === null) writeFileSync("config/agent.json", proposal);
else if (currentConf !== chosenConf) writeFileSync("config/agent.proposed.json", proposal);
const proposalNote =
  currentConf !== null && currentConf !== chosenConf
    ? `**Proposta pendente:** o backtest sugere confiança > ${chosenConf} (hoje ${currentConf}). Está em \`config/agent.proposed.json\`; para aceitar, copie sobre \`config/agent.json\` e reinicie o agente.`
    : `Limiar em uso: ${currentConf ?? chosenConf} (sem proposta de mudança).`;
log(`chosen confidence threshold ${chosenConf}; live model trained on ${recent.length} samples`);

// ---------- report ----------
const d = (t: number) => new Date(t).toISOString().slice(0, 10);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const n2 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : "∞");
const mrow = (label: string, m: Metrics, killed = false) =>
  `| ${label} | ${m.trades} | ${pct(m.winRate)} | ${m.avgR.toFixed(3)} | ${n2(m.profitFactor)} | ${m.returnPct.toFixed(2)}% | ${m.maxDrawdownPct.toFixed(2)}% | ${m.sharpeDaily.toFixed(2)} | ${killed ? "sim" : "não"} |`;
const calTable = (c: ReturnType<typeof calibrationReport>) =>
  ["| faixa prevista | n | média prevista | observado |", "|---|---|---|---|",
    ...c.table.filter((b) => b.n > 0).map((b) => `| ${b.bin} | ${b.n} | ${pct(b.predicted)} | ${pct(b.observed)} |`)].join("\n");

const report = `# Backtest walk-forward (Fase 5)

Gerado em ${new Date().toISOString()} por \`npm run backtest\`.

- Ativos: ${assets.map((a) => a.symbol).join(", ")}
- Dados: candles de 15 min da Binance USDT-M, ${d(assets[0]!.candles[0]!.t)} a ${d(assets[0]!.candles.at(-1)!.t)}
- Walk-forward: treino em ${TRAIN_DAYS} dias, teste nos ${TEST_DAYS} dias seguintes, ${wf.folds.length} janelas, purge de ${cfgFinal.strategy.horizon + 1} candles entre treino e teste
- Período fora da amostra: ${d(testStart)} a ${d(testEnd)}; **seleção** do limiar em ${d(testStart)}–${d(mid)}, **avaliação** em ${d(mid)}–${d(testEnd)}
- Custos: taxa taker ${base.strategy.takerFeePct}% por lado, slippage ${base.strategy.slippagePct}% por lado, funding real; stop e alvo no mesmo candle contam como stop
- Capital inicial simulado: US$ 10.000 por período

## Resultado em uma frase

${edge
  ? `Com o limiar escolhido (confiança > ${chosenConf}), o período de avaliação, que não foi usado para escolher nada, teve expectativa positiva (${chosen!.evalM.avgR.toFixed(3)} R por trade em ${chosen!.evalM.trades} trades). Isso é evidência, não prova: ${chosen!.evalM.trades} trades em poucos meses ainda têm muita variância.`
  : `**Não há edge demonstrado.** ${chosen ? `O limiar que foi melhor na seleção (confiança > ${chosenConf}) não se sustentou na avaliação (${chosen.evalM.avgR.toFixed(3)} R por trade em ${chosen.evalM.trades} trades).` : `Nenhum limiar teve ao menos ${MIN_TRADES_TO_SELECT} trades com expectativa positiva no período de seleção.`} O modo live deve continuar travado; o paper trading serve para coletar mais evidência.`}

## Sua regra original (confiança > 0,80, ou probabilidade > ${pct(confidenceToProb(0.8))})

${userRule.full.trades === 0 ? `Gerou **zero trades** em ${wf.folds.length} meses fora da amostra. O modelo calibrado quase nunca dá mais de ${pct(confidenceToProb(0.8))} de chance para um lado em 8 horas. Por isso o limiar foi ajustado (abaixo), como previsto na arquitetura.` : `Gerou ${userRule.full.trades} trades fora da amostra.`}

## Varredura do limiar de confiança

Escolha feita **só** com o período de seleção (critério: soma de R / √trades, mínimo ${MIN_TRADES_TO_SELECT} trades e R médio > 0). O período de avaliação mostra o que aconteceu depois, sem reajuste.

| confiança > | prob. > | seleção: trades | seleção: R médio | avaliação: trades | avaliação: R médio | avaliação: retorno | avaliação: DD máx |
|---|---|---|---|---|---|---|---|
${rows.map((r) => `| ${r.conf}${r.conf === chosenConf ? " ✅" : ""} | ${pct(confidenceToProb(r.conf))} | ${r.sel.trades} | ${r.sel.avgR.toFixed(3)} | ${r.evalM.trades} | ${r.evalM.avgR.toFixed(3)} | ${r.evalM.returnPct.toFixed(2)}% | ${r.evalM.maxDrawdownPct.toFixed(2)}% |`).join("\n")}

## Limiar escolhido (${chosenConf}) em detalhe

| período | trades | acerto | R médio | profit factor | retorno | DD máx | Sharpe (diário, anual.) | kill switch |
|---|---|---|---|---|---|---|---|---|
${mrow("seleção", chosenRow.sel, chosenRow.killedSel)}
${mrow("avaliação", chosenRow.evalM, chosenRow.killedEval)}
${mrow("tudo fora da amostra", chosenRow.full)}

Com b = 2, o ponto de equilíbrio antes de custos é 33,3% de acerto.

## Calibração do modelo de direção (fora da amostra, ${calLong.n.toLocaleString("pt-BR")} candles)

**Long** — taxa base ${pct(calLong.baseRate)}, Brier ${calLong.brier.toFixed(4)} vs ${calLong.brierBase.toFixed(4)} da taxa base (skill ${(calLong.skill * 100).toFixed(2)}%)

${calTable(calLong)}

**Short** — taxa base ${pct(calShort.baseRate)}, Brier ${calShort.brier.toFixed(4)} vs ${calShort.brierBase.toFixed(4)} da taxa base (skill ${(calShort.skill * 100).toFixed(2)}%)

${calTable(calShort)}

Skill positivo = o modelo prevê melhor que chutar a taxa média. Valores perto de zero são o normal em cripto de 15 min.

## Modelo em produção

- \`models/reflex.json\`: treinado nos últimos ${TRAIN_DAYS} dias (${recent.length.toLocaleString("pt-BR")} amostras), calibração isotônica nos 20% finais
- ${proposalNote}
- Kelly ¼: ${live.oosSignals >= cfgFinal.strategy.minOosSignals ? `**liberado** (${live.oosSignals} sinais fora da amostra com expectativa positiva)` : `**travado** no risco mínimo de ${cfgFinal.risk.minRiskPct}% por trade (${live.oosSignals} sinais válidos; precisa de ${cfgFinal.strategy.minOosSignals} com expectativa positiva)`}

## Limites deste backtest

- Um ano e meio de dados, num único ciclo de mercado. Não cobre todos os regimes.
- Open interest não entra (a Binance só guarda 1 mês de histórico).
- Fills simulados no fechamento do candle; o real entra ~5 s depois.
- Escolher um limiar entre ${SWEEP.length} é uma forma de ajuste; por isso a avaliação é separada, mas o risco de sorte continua.
- Não é recomendação de investimento.
`;
writeFileSync("reports/backtest.md", report);
log(`wrote reports/backtest.md and models/reflex.json; ${proposalNote.replaceAll("**", "")}`);
