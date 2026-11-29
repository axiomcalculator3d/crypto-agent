# SPEC — Agente de trading cripto autônomo (Fase 1 de 6)

Status: **aprovada (Gate 1), 2026-11-29**
Data: 2026-11-29

> **Revisão 2026-11-29:** o operador pediu custo zero. O Jev (pago) foi substituído por um Reflexo local com o mesmo schema de 5 saídas e os mesmos gates. Onde esta spec diz "Jev", leia "Reflexo"; os detalhes estão em [ARCHITECTURE.md](ARCHITECTURE.md) §6. O resto da spec continua valendo.

## 1. Objetivo

Um agente que roda 24/7, avalia cada candle de 15 min de um conjunto pequeno de ativos aprovados, e abre ou fecha posições em Binance USDT-M perpétuos quando um setup passa em todos os gates do código. O operador aprova cada fase do projeto e é a única pessoa que pode ligar o modo live.

Fora de escopo nesta versão: market making, HFT, arbitragem entre exchanges, mais de uma exchange, alavancagem acima do teto definido em §7.

## 2. Decisões já fixadas

| Item | Decisão |
|---|---|
| Processo | 6 fases com gate de aprovação: spec → arquitetura → plano → build test-first → revisão → ship. Sem AgenKit (código fechado, não auditável). |
| Exchange | Binance USDT-M perps (long e short) |
| Modo inicial | Backtest, depois paper na testnet da Binance Futures. Live só por ação manual do operador. |
| Timeframe | 15 min |
| Stack | Node 24 + TypeScript, `vitest`, `ccxt`, SDK `@typesafe-ai/sdk`, SQLite. Python não está instalado nesta máquina e o Jev tem SDK JS oficial. |

## 3. As duas camadas

```
 CÉREBRO (offline, lento, Claude)              REFLEXO (online, por candle)
 ─────────────────────────────────             ─────────────────────────────
 research/  → regime + screener + teses        loop/  → fecha candle
           → watchlist.json  ──(Gate)──►               → monta "state" (texto)
 review/    → revisão noturna, calibração              → 1 chamada Jev (5 perguntas)
           → propostas de ajuste ──(Gate)──►           → gates no código
                                                       → sizing (Kelly ¼)
                                                       → risk layer → ordem
```

Regra dura: **o Jev só julga.** Todo threshold, todo tamanho e todo efeito colateral (ordem, cancelamento, alavancagem) é decidido por código determinístico e testado. A resposta do Jev é um input, nunca um comando.

A latência de ~81 ms do Jev não importa num candle de 15 min. O que importa é que a resposta é tipada e barata o bastante para rodar em todo candle e em todo o backtest.

## 4. Camada de pesquisa (Cérebro)

### 4.1 Regime de mercado
Coletado por código a partir de fontes públicas e salvo com data e fonte:

- Tendência de BTC e ETH (EMA 20/50/200 no 4h e 1d, ATR, realized vol)
- Dominância de BTC, total market cap (CoinGecko)
- Liquidez de stablecoins: supply total e variação de 7/30d (DefiLlama)
- Funding e open interest agregados dos ativos da watchlist (Binance)
- Macro: DXY, juros de 2 anos dos EUA, calendário de FOMC/CPI (entrada manual ou fonte a definir na Fase 2)
- Rotação de narrativa: performance relativa por setor (L1, L2, DeFi, AI, RWA, memes) em 7/30d

Saída: `research/regime.json` com o regime em uma de `trending | mean_reverting | high_vol | crisis` e os números que justificam.

### 4.2 Screener de setups assimétricos
Para cada candidato listado nos perps da Binance, o código coleta: supply circulante vs total, cronograma de unlocks nos próximos 90 dias, revenue e fees (DefiLlama), TVL, usuários ativos quando houver fonte, concentração de holders (top 10/100) e se o valor acumula para o token (buyback, burn, fee share, staking real ou nenhum).

Para cada um dos 5 a 10 finalistas, a tese registra:
- Catalisadores **confirmados** (com link e data) separados dos **especulativos**
- O **bear case** escrito com o mesmo esforço da tese
- A **evidência que invalida** a tese, em termos mensuráveis (ex.: "TVL cai abaixo de X", "unlock de Y% sem absorção")

Saída: `research/watchlist.json` + `research/REPORT.md`.

**Gate de pesquisa:** o operador aprova a watchlist antes de o loop operar qualquer ativo. Eu não sou consultor de investimentos licenciado; a pesquisa é uma triagem baseada em dados, e a decisão de incluir cada ativo é do operador.

## 5. Schema de decisão do Jev

Uma chamada por ativo por candle, as cinco perguntas avaliadas em paralelo na mesma requisição (`POST https://api.typesafe.ai/v1/systemone`, modelo `jev-latest`).

| id | tipo Jev | domínio | uso no código |
|---|---|---|---|
| `regime` | `choice` | trending, mean_reverting, high_vol, crisis | contexto; `crisis` bloqueia entradas |
| `direction` | `choice` | long, short, neutral | lado + probabilidade para o sizing |
| `toxic_flow` | `noul` | probabilidade 0–1 | `> 0.5` conta como `true` e bloqueia |
| `setup_quality` | `score` | 0 a 3 | precisa ser ≥ 2 |
| `risk_state` | `choice` | safe, near_limit, reduce | precisa ser `safe` |

A verificar na Fase 2 contra a referência da API: a escala exata do tipo `score` (as docs mostram 0–1 com `legend`; o código vai mapear para 0–3) e o limite de tamanho do `state`.

O `state` é texto montado só com dados disponíveis no fechamento do candle (sem lookahead): OHLCV recente, indicadores, funding, OI, posição atual, P&L do dia, distância aos limites de risco, resumo da tese do ativo e o regime macro.

## 6. Gate de disparo e sizing

Uma entrada só acontece se **todas** forem verdadeiras:

1. `setup_quality ≥ 2`
2. `direction ∈ {long, short}` e a confiança da direção `> 0.80`
3. `risk_state == safe` (do Jev) **e** o risk layer do código também diz safe (§7)
4. `toxic_flow` falso
5. `regime ≠ crisis`
6. o ativo está na watchlist aprovada

Sizing com Kelly fracionário:

- `f* = p − (1 − p) / b`, onde `p` é a probabilidade calibrada de acerto e `b` é a razão take-profit / stop-loss da ordem bracket
- tamanho = `min(0.25 · f*, teto de risco por trade)`; se `f* ≤ 0`, não entra

**Correção importante ao desenho original:** a confiança do Jev não é, de saída, a probabilidade de o trade dar lucro. Ela mede quão certo o modelo está da própria classificação. Usar esse número direto no Kelly superdimensiona posições. Por isso:

- Até haver **200 sinais resolvidos** (backtest + paper), o tamanho é fixo no mínimo (0,25% do equity em risco).
- Depois, `p` vem de uma calibração (regressão isotônica) que mapeia a confiança do Jev para a taxa de acerto observada. A calibração é refeita na revisão noturna e reportada com Brier score e curva de confiabilidade.

## 7. Risk layer (só código)

Defaults conservadores, o operador ajusta na Fase 2:

| Limite | Default |
|---|---|
| Risco por trade (distância ao stop × tamanho) | ≤ 1% do equity |
| Alavancagem máxima | 3x, margem isolada |
| Posições simultâneas | ≤ 3 |
| Perda diária | 3% → para de abrir posições até 00:00 UTC |
| Drawdown desde o pico | 10% → kill switch, fecha tudo, só o operador reseta |
| Toda entrada | com stop-loss e take-profit reduce-only na exchange no mesmo ato |
| Dados velhos (> 2 candles) ou erro/timeout do Jev | hold, nenhuma entrada |
| Erro de exchange | retry idempotente com `clientOrderId`; se o estado ficar incerto, reconcilia antes de agir |

O `risk_state` do código vem destes números (`near_limit` a 70% de qualquer limite, `reduce` a 90%). Se o código e o Jev discordarem, vale o mais conservador.

## 8. Modos

- `backtest`: replay de candles históricos, chama o Jev em cada candle (com cache), simula taxas, funding e slippage.
- `paper`: Binance Demo Trading (`demo-fapi.binance.com`), ordens reais no ambiente demo.
- `live`: exige `MODE=live` **e** `LIVE_CONFIRM=EU_ENTENDO_O_RISCO` no `.env` **e** o arquivo `live.approved` criado pelo operador. Eu nunca ligo o modo live.

## 9. Operação 24/7

- Processo supervisionado (pm2 no Windows ou num VPS); laptop dormindo derruba o loop, então o ship recomenda VPS.
- Journal em SQLite: cada candle, o state enviado, a resposta do Jev, a decisão do gate e o motivo, as ordens.
- Alerta opcional por Telegram em entradas, saídas, limites atingidos e falhas.
- Revisão noturna (Cérebro): lê o journal, atualiza calibração, escreve `review/AAAA-MM-DD.md` com propostas. Nenhuma proposta altera thresholds sem passar por um gate.

## 10. As 6 fases e o que fecha cada uma

| Fase | Entrega | Critério para o gate |
|---|---|---|
| 1 Spec | este arquivo | operador aprova |
| 2 Arquitetura | `ARCHITECTURE.md`: módulos, interfaces, fontes de dados confirmadas, schema Jev validado com uma chamada real | operador aprova; 1 chamada Jev real retorna o schema esperado |
| 3 Plano | `PLAN.md`: tarefas pequenas, cada uma com o teste que a fecha | operador aprova |
| 4 Build test-first | risk layer, gates, sizing, journal, adaptadores, backtester, research | todos os testes passam; risk layer com 100% de cobertura de ramos |
| 5 Revisão | revisão adversarial do código + backtest out-of-sample | sem achado crítico aberto; relatório de backtest com taxas incluídas |
| 6 Ship | paper 24/7 na testnet | 2 semanas de paper sem falha operacional; só então o operador decide sobre live |

## 11. O que o operador precisa fornecer

- Chave da API TypeSafe (console.typesafe.ai) — vai no `.env`, nunca no chat
- Chaves da Binance **Demo Trading** (demo.binance.com → API Management; a antiga testnet.binancefuture.com agora redireciona para lá) — idem
- Mais tarde, se e quando quiser live: chaves reais com permissão só de trading de futuros, **sem permissão de saque**, e IP restrito

## 12. Riscos que esta spec não elimina

- Não há garantia de edge. O backtest pode mostrar que a estratégia não funciona, e esse é um resultado válido da Fase 5.
- O Jev está em early access; os números de latência e custo são do próprio fornecedor. Mudanças na API ou no modelo quebram a calibração.
- Perps com alavancagem podem perder mais rápido do que o loop reage; o stop na exchange é a proteção, não o loop.
- Isto não é recomendação de investimento.
