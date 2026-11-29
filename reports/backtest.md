# Backtest walk-forward (Fase 5)

Gerado em 2026-11-29T18:01:15.414Z por `npm run backtest`.

- Ativos: BTCUSDT, ETHUSDT, SOLUSDT, BNBUSDT, XRPUSDT, DOGEUSDT, ADAUSDT, LINKUSDT
- Dados: candles de 15 min da Binance USDT-M, 2025-06-07 a 2026-11-29
- Walk-forward: treino em 180 dias, teste nos 30 dias seguintes, 12 janelas, purge de 33 candles entre treino e teste
- Período fora da amostra: 2025-12-12 a 2026-12-07; **seleção** do limiar em 2025-12-12–2026-06-10, **avaliação** em 2026-06-10–2026-12-07
- Custos: taxa taker 0.05% por lado, slippage 0.02% por lado, funding real; stop e alvo no mesmo candle contam como stop
- Capital inicial simulado: US$ 10.000 por período

## Resultado em uma frase

**Não há edge demonstrado.** Nenhum limiar teve ao menos 30 trades com expectativa positiva no período de seleção. O modo live deve continuar travado; o paper trading serve para coletar mais evidência.

## Sua regra original (confiança > 0,80, ou probabilidade > 86.7%)

Gerou **zero trades** em 12 meses fora da amostra. O modelo calibrado quase nunca dá mais de 86.7% de chance para um lado em 8 horas. Por isso o limiar foi ajustado (abaixo), como previsto na arquitetura.

## Varredura do limiar de confiança

Escolha feita **só** com o período de seleção (critério: soma de R / √trades, mínimo 30 trades e R médio > 0). O período de avaliação mostra o que aconteceu depois, sem reajuste.

| confiança > | prob. > | seleção: trades | seleção: R médio | avaliação: trades | avaliação: R médio | avaliação: retorno | avaliação: DD máx |
|---|---|---|---|---|---|---|---|
| 0.8 ✅ | 86.7% | 0 | 0.000 | 0 | 0.000 | 0.00% | 0.00% |
| 0.6 | 73.3% | 0 | 0.000 | 0 | 0.000 | 0.00% | 0.00% |
| 0.4 | 60.0% | 0 | 0.000 | 0 | 0.000 | 0.00% | 0.00% |
| 0.3 | 53.3% | 0 | 0.000 | 0 | 0.000 | 0.00% | 0.00% |
| 0.2 | 46.7% | 0 | 0.000 | 0 | 0.000 | 0.00% | 0.00% |
| 0.15 | 43.3% | 0 | 0.000 | 44 | -0.660 | -7.05% | 7.12% |
| 0.1 | 40.0% | 0 | 0.000 | 44 | -0.490 | -5.30% | 7.15% |
| 0.05 | 36.7% | 68 | -0.287 | 49 | -0.412 | -4.98% | 7.15% |

## Limiar escolhido (0.8) em detalhe

| período | trades | acerto | R médio | profit factor | retorno | DD máx | Sharpe (diário, anual.) | kill switch |
|---|---|---|---|---|---|---|---|---|
| seleção | 0 | 0.0% | 0.000 | 0.00 | 0.00% | 0.00% | 0.00 | não |
| avaliação | 0 | 0.0% | 0.000 | 0.00 | 0.00% | 0.00% | 0.00 | não |
| tudo fora da amostra | 0 | 0.0% | 0.000 | 0.00 | 0.00% | 0.00% | 0.00 | não |

Com b = 2, o ponto de equilíbrio antes de custos é 33,3% de acerto.

## Calibração do modelo de direção (fora da amostra, 270.648 candles)

**Long** — taxa base 26.6%, Brier 0.1969 vs 0.1954 da taxa base (skill -0.76%)

| faixa prevista | n | média prevista | observado |
|---|---|---|---|
| 0.0-0.1 | 2037 | 5.5% | 14.9% |
| 0.1-0.2 | 19755 | 15.1% | 26.7% |
| 0.2-0.3 | 179459 | 25.4% | 25.6% |
| 0.3-0.4 | 64022 | 33.7% | 29.2% |
| 0.4-0.5 | 5375 | 42.9% | 35.0% |

**Short** — taxa base 29.1%, Brier 0.2092 vs 0.2065 da taxa base (skill -1.35%)

| faixa prevista | n | média prevista | observado |
|---|---|---|---|
| 0.1-0.2 | 4937 | 15.4% | 34.4% |
| 0.2-0.3 | 169098 | 25.8% | 28.8% |
| 0.3-0.4 | 94587 | 33.2% | 29.4% |
| 0.4-0.5 | 2026 | 42.3% | 31.5% |

Skill positivo = o modelo prevê melhor que chutar a taxa média. Valores perto de zero são o normal em cripto de 15 min.

## Modelo em produção

- `models/reflex.json`: treinado nos últimos 180 dias (69.124 amostras), calibração isotônica nos 20% finais
- Limiar em uso: 0.8 (sem proposta de mudança).
- Kelly ¼: **travado** no risco mínimo de 0.25% por trade (0 sinais válidos; precisa de 200 com expectativa positiva)

## Limites deste backtest

- Um ano e meio de dados, num único ciclo de mercado. Não cobre todos os regimes.
- Open interest não entra (a Binance só guarda 1 mês de histórico).
- Fills simulados no fechamento do candle; o real entra ~5 s depois.
- Escolher um limiar entre 8 é uma forma de ajuste; por isso a avaliação é separada, mas o risco de sorte continua.
- Não é recomendação de investimento.
