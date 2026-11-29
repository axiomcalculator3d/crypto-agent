import { calibrationReport } from "../backtest/walkForward.ts";
import type { Config } from "../config.ts";
import type { VerdictRow } from "../journal/journal.ts";
import { barrierOutcome } from "../labels/tripleBarrier.ts";
import type { Candle, Direction } from "../types.ts";

export interface ReviewInput {
  since: number;
  until: number;
  mode: string;
  verdicts: VerdictRow[];
  candles: Map<string, Candle[]>;
  trades: { symbol: string; side: string; pnl: number; reason: string; pWin: number }[];
  equity: { ts: number; equity: number }[];
  events: { ts: number; level: string; message: string }[];
  cfg: Config;
}

/** Label each journaled verdict with what actually happened next (only once the horizon has passed). */
export function realizedLabels(verdicts: VerdictRow[], candles: Map<string, Candle[]>, cfg: Config) {
  const out: { v: VerdictRow; y: Direction }[] = [];
  for (const v of verdicts) {
    const cs = candles.get(v.symbol);
    if (!cs || !(v.atr > 0)) continue;
    const i = cs.findIndex((c) => c.t === v.ts);
    if (i < 0 || i + cfg.strategy.horizon >= cs.length) continue;
    const long = barrierOutcome(cs, i, v.atr, "long", cfg.strategy).outcome === "tp";
    const short = !long && barrierOutcome(cs, i, v.atr, "short", cfg.strategy).outcome === "tp";
    out.push({ v, y: long ? "long" : short ? "short" : "neutral" });
  }
  return out;
}

export function reviewMarkdown(x: ReviewInput): string {
  const labeled = realizedLabels(x.verdicts, x.candles, x.cfg);
  const cl = calibrationReport(labeled.map((l) => ({ p: l.v.pLong, y: Number(l.y === "long") })), 5);
  const cs = calibrationReport(labeled.map((l) => ({ p: l.v.pShort, y: Number(l.y === "short") })), 5);
  const pnl = x.trades.reduce((s, t) => s + t.pnl, 0);
  const wins = x.trades.filter((t) => t.pnl > 0).length;
  const eq0 = x.equity[0]?.equity;
  const eq1 = x.equity.at(-1)?.equity;
  const actions = new Map<string, number>();
  for (const v of x.verdicts) actions.set(v.action, (actions.get(v.action) ?? 0) + 1);
  const topConf = [...x.verdicts].sort((a, b) => b.confidence - a.confidence).slice(0, 5);
  const errors = x.events.filter((e) => e.level !== "info");
  const proposals: string[] = [];
  if (labeled.length >= 500 && cl.skill <= 0 && cs.skill <= 0)
    proposals.push("o modelo não mostra skill ao vivo (Brier pior que a taxa base nos dois lados): manter live travado e retreinar com `npm run backtest`");
  if (x.verdicts.length > 0 && (actions.get("enter") ?? 0) === 0)
    proposals.push(`nenhuma entrada no período; maior confiança vista foi ${topConf[0]?.confidence.toFixed(3) ?? "?"} contra o limiar ${x.cfg.strategy.minDirectionConfidence}. Mudar o limiar exige aprovação (gate) e deve se basear no backtest, não neste número`);
  if (errors.length > 0) proposals.push(`${errors.length} avisos/erros operacionais: ver lista abaixo`);
  const d = (t: number) => new Date(t).toISOString().slice(0, 16).replace("T", " ");
  return `# Revisão ${new Date(x.until).toISOString().slice(0, 10)} (${x.mode})

Período: ${d(x.since)} a ${d(x.until)} UTC. Gerado automaticamente; propostas não mudam nada sem aprovação do operador.

## Conta
- Equity: ${eq0?.toFixed(2) ?? "?"} → ${eq1?.toFixed(2) ?? "?"}
- Trades fechados: ${x.trades.length} (${wins} ganhos), P&L ${pnl.toFixed(2)}
${x.trades.map((t) => `  - ${t.symbol} ${t.side}: ${t.pnl.toFixed(2)} (${t.reason}, p=${Number.isFinite(t.pWin) ? t.pWin.toFixed(2) : "?"})`).join("\n")}

## Decisões
- Candles avaliados: ${x.verdicts.length} (${[...actions].map(([a, n]) => `${a}: ${n}`).join(", ")})
- Maiores confianças de direção: ${topConf.map((v) => `${v.symbol} ${v.choice} ${v.confidence.toFixed(3)}`).join("; ") || "—"}

## Calibração ao vivo (${labeled.length} previsões com resultado já conhecido)
- Long: Brier ${cl.brier.toFixed(4)} vs taxa base ${cl.brierBase.toFixed(4)} (skill ${(cl.skill * 100).toFixed(2)}%)
- Short: Brier ${cs.brier.toFixed(4)} vs taxa base ${cs.brierBase.toFixed(4)} (skill ${(cs.skill * 100).toFixed(2)}%)

## Propostas
${proposals.length ? proposals.map((p) => `- ${p}`).join("\n") : "- nenhuma"}

## Avisos e erros
${errors.length ? errors.map((e) => `- ${d(e.ts)} [${e.level}] ${e.message}`).join("\n") : "- nenhum"}
`;
}
