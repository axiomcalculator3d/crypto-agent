# ARQUITETURA (Fase 2 de 6) — revisão 2: 100% grátis

Status: **rascunho, aguardando aprovação do operador (Gate 2)**
Base: [SPEC.md](SPEC.md), aprovada em 2026-11-29.
Revisão 2 (2026-11-29): o operador pediu custo zero. O Jev exige créditos pagos para criar a chave, então o **Reflexo passa a ser um modelo local**, com as mesmas 5 saídas tipadas. A interface `Reflex` fica aberta para plugar o Jev depois, se um dia valer a pena.

## 1. Custo zero: o que usa cada parte

| Parte | Fonte | Custo |
|---|---|---|
| Decisão por candle (Reflexo) | modelo local em TypeScript, treinado com dados da Binance | grátis |
| Candles, funding, open interest | API pública de mercado da Binance (`fapi.binance.com`), sem chave | grátis |
| Paper trading | Binance **Demo Trading** (`demo-fapi.binance.com`), chave criada em demo.binance.com | grátis |
| Dominância, market cap, setores | CoinGecko API pública (sem chave, limite baixo; chave Demo grátis opcional) | grátis |
| TVL, fees, revenue, stablecoins | DefiLlama API grátis | grátis |
| Unlocks, holders, usuários ativos | sem API grátis → entrada manual para os 5–10 finalistas, com link e data | grátis |
| Pesquisa profunda e revisão (Cérebro) | Claude Code, que você já usa | já pago |
| Rodar 24/7 | seu PC sem suspensão, ou uma VM grátis (ex.: Oracle Cloud Always Free) | grátis |

## 2. O que mudou em relação à spec depois de ler as docs

| Tema | Spec dizia | Realidade | Como fica |
|---|---|---|---|
| Motor de decisão | Jev | Exige créditos pagos | Reflexo local (§6) |
| Testnet Binance | testnet.binancefuture.com | Virou **Demo Trading**: REST `https://demo-fapi.binance.com` | Modo `paper` usa Demo Trading via `ccxt` `enableDemoTrading(true)`; o código confere o host na inicialização |
| Stop/take-profit | "no mesmo ato da entrada" | Desde 2025-12-09 ordens condicionais vão para `POST /fapi/v1/algoOrder`. Não há bracket nativo | Entrada a mercado, depois SL e TP como duas algo orders `closePosition=true`. Se o SL falhar, a posição é fechada na hora (§5) |
| Calibração | precisava esperar 200 trades | O modelo local é treinado no **resultado do trade** (bateu o TP antes do SL?), então a probabilidade já é a chance de acerto, calibrada fora da amostra | Kelly ¼ liberado assim que o backtest walk-forward tiver ≥ 200 sinais fora da amostra e Brier melhor que a taxa base |
| Open interest histórico | backtest com OI | `openInterestHist` guarda **só o último mês** | Backtest longo roda sem OI; o loop grava OI a cada candle |

## 3. Stack

- Node 24, TypeScript (ESM), `tsx`, `vitest`, `zod`
- `ccxt` 4.5.x (`binanceusdm`) para dados e ordens; algo orders pela chamada implícita quando o método unificado não cobrir
- `node:sqlite` embutido no Node
- Nenhuma dependência paga. Nenhuma biblioteca de ML: regressão logística e isotônica cabem em ~200 linhas testadas

## 4. Módulos

```
src/
  config/        zod: limites de risco, ativos, modo, thresholds  (puro)
  features/      EMA, ATR, realized vol, retornos, z-score de funding, pavios  (puro)
  labels/        triple barrier: TP-long, TP-short ou nada em 32 candles  (puro)
  reflex/
    Reflex.ts    interface: features → Verdict {regime, direction, toxic_flow, setup_quality}
    model.ts     regressão logística multinomial (L2), treino e predição  (puro)
    isotonic.ts  calibração isotônica (PAV) por classe  (puro)
    rules.ts     regime, toxic_flow e setup_quality por regras  (puro)
    local.ts     implementação Reflex com os pesos treinados (arquivo JSON versionado)
  risk/
    riskLayer.ts conta + posições + limites → safe | near_limit | reduce | halt | kill  (puro)
  decision/
    gate.ts      Verdict + risco + watchlist → Enter | Exit | Hold, com motivo  (puro)
    sizing.ts    Kelly ¼ com tetos  (puro)
  exchange/
    Exchange.ts  interface
    binance.ts   ccxt (demo ou live)
    simulated.ts backtest: taxas, slippage, funding, SL/TP intrabar (pior caso)
  journal/       SQLite: candles, features, verdicts, decisões, ordens, fills, equity
  loop/          um candle; agendador alinhado ao fechamento
  backtest/      walk-forward: treina em janela passada, testa na seguinte, repete
  research/
    sources/     binance.ts, coingecko.ts, defillama.ts, manual.ts
    regime.ts    → research/regime.json
    screener.ts  → research/watchlist.json + research/REPORT.md
  review/        relatório noturno → review/AAAA-MM-DD.md
  ops/           heartbeat, travas do modo live, alertas Telegram (opcional, grátis)
scripts/
  data-probe.ts  confere ao vivo todas as fontes grátis (fecha o Gate 2)
```

Regra de dependência: `features`, `labels`, `reflex`, `risk` e `decision` são puros, sem I/O. É aí que ficam todas as regras de dinheiro.

## 5. Um candle, passo a passo

```
t = fechamento do candle de 15m + 5 s
 1. busca candle fechado, funding, OI, conta, posições             (exchange)
 2. dado com ≤ 2 candles de atraso e posições batendo com o journal senão → Hold + alerta
 3. riskLayer → safe | near_limit | reduce | halt | kill            (puro)
 4. para cada ativo da watchlist aprovada:
    a. features                                                    (puro)
    b. reflex.judge(features) → Verdict                            (puro, < 1 ms)
    c. gate(Verdict, risco, posição) → decisão                     (puro)
    d. se Enter: sizing → quantidade                               (puro)
 5. executa em série com clientOrderId determinístico              (exchange)
 6. grava tudo no journal, inclusive o motivo de cada Hold         (journal)
```

Saídas: SL/TP na exchange; ou pelo código quando a direção oposta passa no gate, o risco vira `reduce`, o regime vira `crisis`, ou após 32 candles (8 h).

Ciclo de uma ordem:
1. `setLeverage` e margem isolada (na inicialização)
2. Entrada a mercado, `clientOrderId = hash(ativo, candle, lado)`
3. SL = 1,5 × ATR do preço de entrada; TP = b × distância do SL (b = 2, configurável)
4. Duas algo orders `STOP_MARKET` e `TAKE_PROFIT_MARKET`, `closePosition=true`, `workingType=MARK_PRICE`
5. Se o SL falhar após 2 tentativas: fecha a posição a mercado e alerta. **Posição sem stop não sobrevive.**
6. Reconciliação a cada candle: posição sem SL recebe SL ou é fechada

## 6. O Reflexo local (mesmo schema que você definiu)

| Saída | Como é calculada | Tipo |
|---|---|---|
| `regime` | regras: inclinação e alinhamento das EMAs, percentil da vol de 30 dias, velocidade da queda + funding extremo → `trending`, `mean_reverting`, `high_vol`, `crisis`, com probabilidades por softmax dos escores | escolha |
| `direction` | regressão logística multinomial treinada com rótulos triple barrier (long ganhou / short ganhou / nenhum em 8 h), depois calibração isotônica fora da amostra | escolha + probabilidades |
| `toxic_flow` | regras: \|z\| do funding > 2,5, pavio > 60% do range com volume > 3× a média, ou queda > 3 ATR em 1 candle | bool |
| `setup_quality` | soma de 4 confirmações, 0 a 3: tendência a favor, recuo até a EMA 20 (≤ 0,5 ATR), espaço até o próximo nível ≥ b × stop, volume confirmando | 0–3 |
| `risk_state` | só o risk layer do código (§7 da spec) | escolha |

Gate (igual ao que você definiu): `setup_quality ≥ 2`, confiança da direção `> 0,80` (com 3 opções = probabilidade calibrada `> 0,8667`), `risk_state = safe`, `toxic_flow` falso, regime ≠ `crisis`, ativo na watchlist.

Aviso honesto: um modelo calibrado raramente dá mais de 87% de chance para um lado em 8 horas de cripto. Esse gate pode gerar pouquíssimos trades. O backtest da Fase 5 vai mostrar quantos; se forem poucos demais, eu proponho o ajuste e você decide no gate.

Sizing: `f* = p − (1 − p)/b`, tamanho = `min(0,25 · f*, 1% de risco do equity)`. Antes de 200 sinais fora da amostra, tamanho fixo de 0,25% de risco.

Treino: walk-forward com 12 meses de candles de 15 min por ativo. O modelo é retreinado toda semana pela revisão noturna e só entra em uso se o Brier fora da amostra não piorar. Os pesos ficam num JSON versionado.

## 7. Modo live: três travas

1. `MODE=live` no `.env`
2. `LIVE_CONFIRM=EU_ENTENDO_O_RISCO` no `.env`
3. o arquivo `live.approved` com a data de hoje ou posterior, criado pelo operador

Faltando qualquer uma, roda em `paper` e avisa. O código pede as permissões da chave e **recusa rodar se a chave puder sacar**.

## 8. Testes (Fase 4)

- `risk/`, `decision/`: testes de tabela, 100% de cobertura de ramos
- `labels/`: TP e SL no mesmo candle → conta como stop (pior caso)
- `reflex/`: logística recupera pesos conhecidos em dados sintéticos; isotônica é monotônica; nenhum dado futuro entra nas features (teste de lookahead)
- `exchange/simulated`: gaps, funding, taxas
- Fluxo de ordem com exchange falsa: SL falha → posição fechada; chamada repetida → uma ordem só
- Travas do modo live: as 8 combinações
- Backtest determinístico: mesmo input → mesmo resultado

## 9. Fontes conferidas

Binance (general-info, change-log, New-Algo-Order, funding e OI), ccxt (`enableDemoTrading`), DefiLlama (api-docs, free), CoinGecko (Demo/público). O `scripts/data-probe.ts` confere cada uma ao vivo.

## 10. Gate 2

Fecha quando: (a) você aprova este documento e (b) `npm run probe` acessa todas as fontes grátis e devolve dados no formato esperado. Para o paper trading (Fase 6) você vai precisar criar uma chave grátis no Binance Demo Trading; até lá não é preciso nenhuma chave.
