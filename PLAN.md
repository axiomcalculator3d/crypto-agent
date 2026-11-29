# PLANO (Fase 3 de 6)

Status: aprovado junto com o Gate 2 ("faça os ajustes necessários e prossiga"), 2026-11-29.
Cada tarefa fecha com o teste indicado. Ordem = ordem de build (test-first).

| # | Tarefa | Arquivo(s) | Fecha com |
|---|---|---|---|
| 1 | Config com defaults da spec, validada por zod | `src/config.ts` | `config.test.ts`: defaults batem com SPEC §7; valores inválidos são recusados |
| 2 | Indicadores causais (EMA, ATR Wilder, RSI, média móvel) | `src/features/indicators.ts` | valores conhecidos; nenhum valor depende de dado futuro |
| 3 | Matriz de features + vetor do modelo | `src/features/features.ts` | teste de lookahead: features em *i* com a série cortada em *i* = série inteira |
| 4 | Rótulos triple barrier | `src/labels/tripleBarrier.ts` | TP e SL no mesmo candle = stop; sem futuro suficiente = null |
| 5 | Risk layer | `src/risk/riskLayer.ts` | tabela: cada limite, near_limit a 70%, reduce a 90%, halt, kill travado |
| 6 | Gate de entrada e saída | `src/decision/gate.ts` | cada condição sozinha bloqueia; saídas por risco, crise, tempo e sinal oposto |
| 7 | Sizing Kelly ¼ | `src/decision/sizing.ts` | f* ≤ 0 → 0; teto de 1%; mínimo antes da calibração; teto de alavancagem; arredondamento ao step |
| 8 | Regressão logística multinomial | `src/reflex/logistic.ts` | recupera a classe certa em dados sintéticos separáveis; determinística |
| 9 | Isotônica (PAV) | `src/reflex/isotonic.ts` | saída monotônica; reproduz frequências de bins |
| 10 | Regras: regime, toxic_flow, setup_quality | `src/reflex/rules.ts` | cenários sintéticos de tendência, crise e fluxo tóxico |
| 11 | Reflexo local (junta 8–10) + treino com split fit/calib | `src/reflex/reflex.ts` | Verdict sempre válido; probabilidades somam 1 |
| 12 | Dados públicos Binance com cache e paginação | `src/data/binance.ts` | descarta candle ainda aberto; paginação sem buracos nem duplicatas (fetch falso) |
| 13 | Simulador de portfólio (backtest) | `src/backtest/simulator.ts` | SL/TP intrabar pior caso, taxas, funding, risco compartilhado |
| 14 | Walk-forward com purge | `src/backtest/walkForward.ts` | nenhum rótulo de treino invade a janela de teste |
| 15 | Rodar backtest real e escrever relatório | `scripts/backtest.ts` → `reports/backtest.md` | relatório com taxas, curva de calibração e varredura do limiar |
| 16 | Pesquisa: regime de mercado + screener + relatório | `src/research/*` → `research/` | fontes falsas nos testes; execução real gera os 3 arquivos |
| 17 | Journal SQLite | `src/journal/journal.ts` | grava e lê decisões, ordens, equity, estado de risco |
| 18 | Travas do modo live | `src/ops/mode.ts` | as 8 combinações das 3 travas |
| 19 | Exchanges: paper-sim (dados reais, fills simulados) e Binance (demo/live via ccxt) | `src/exchange/*` | paper-sim testado; Binance compila e é verificado ao vivo quando houver chave demo |
| 20 | Ciclo de um candle + agendador | `src/loop/cycle.ts`, `src/loop/run.ts` | exchange falsa: SL falha → posição fechada; ciclo repetido não duplica ordem; dado velho → hold |
| 21 | Revisão noturna | `src/review/nightly.ts` | gera relatório a partir de um journal de teste |
| 22 | Revisão adversarial (Fase 5) | `reports/review.md` | nenhum achado crítico aberto |
| 23 | Ship (Fase 6): loop paper rodando + `RUN.md` | `RUN.md` | loop roda ciclos reais sem erro |

Modos de execução: `paper-sim` (dados reais da Binance, fills simulados localmente, sem chave), `demo` (Binance Demo Trading, chave grátis), `live` (3 travas).
