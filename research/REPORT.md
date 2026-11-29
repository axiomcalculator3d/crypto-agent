# Pesquisa de mercado

Gerado em 2026-11-29T17:50:55.567Z por `npm run research`, só com fontes grátis (Binance, CoinGecko, DefiLlama).
**Isto é uma triagem por dados, não recomendação de investimento.** Nada aqui entra no modo live sem a aprovação do operador em `research/watchlist.json`.

## Regime atual: **mean_reverting**, viés **bearish**

- sem tendência clara: gap EMA50/200 -4.9%, retorno 30d -23.9%, vol 1.01× normal
- viés bearish (pontos -4: BTC e ETH vs EMA200, liquidez de stablecoins 30d -5.54%, retorno 30d do BTC)

| indicador | BTC | ETH |
|---|---|---|
| preço | 59341 | 1647 |
| retorno 7d / 30d | -1.4% / -23.9% | -2.3% / -26.9% |
| EMA50 vs EMA200 (diário) | -4.9% | -8.1% |
| preço vs EMA200 | -20.1% | -26.1% |
| vol anualizada 30d / 1 ano | 45% / 44% | 63% / 60% |
| funding médio 7d (por 8h) | 0.0054% | 0.0033% |
| open interest 30d | -21.3% | -23.9% |

- Market cap total: US$ 2.05 tri; dominância do BTC: 58.6%
- Stablecoins: US$ 281.2 bi (7d -0.65%, 30d -5.54%)
- Macro (DXY, juros, FOMC/CPI): sem fonte grátis confiável integrada; avaliar à parte.

### Rotação de narrativa (24h; a API grátis não dá 7d/30d por setor)

| mais fortes | 24h | mais fracos | 24h |
|---|---|---|---|
| Prediction Markets | 44.8% | TimeFi | -3.3% |
| Options | 38.1% | Morpho Ecosystem | -3.1% |
| Gambling (GambleFi) | 35.9% | Trump-Affiliated | -2.4% |
| Derivatives | 6.1% | Neobank | -2.0% |
| Perpetuals | 5.5% | AI Applications | -1.1% |

## Setups assimétricos: 10 finalistas

Universo: perps USDT da Binance com volume 24h ≥ US$ 20 mi que também são protocolos com receita no DefiLlama (37 candidatos, 20 com receita). Pontuação: P/S relativo ao grupo, receita para holders, float (mcap/FDV), crescimento de fees, desconexão preço × uso e funding.

O que **não** dá para medir de graça e precisa de preenchimento manual em `research/manual.json`: unlocks, concentração de holders, usuários ativos e catalisadores confirmados. Até lá, nenhum catalisador é tratado como confirmado.

### 1. Lido DAO (LDOUSDT) — pontuação 6.18

| métrica | valor |
|---|---|
| market cap | US$ 193.7 mi |
| FDV | US$ 235.3 mi |
| float (mcap/FDV) | 82% |
| fees 30d | US$ 49.6 mi |
| receita 30d | US$ 2.8 mi |
| receita holders 30d | US$ 1.8 mi |
| P/S anual | 5.7× |
| P/F anual | 0.3× |
| TVL | US$ 16.12 bi |
| retorno 30d | -29.1% |
| funding 8h | 0.0001% |
| volume perp 24h | US$ 28.2 mi |

**Tese**
- P/S anualizado 5.7×, entre os mais baratos do grupo
- valor chega ao token: US$ 1.8 mi para holders em 30d (buyback, burn ou fee share)
- 82% do FDV já circula: pouca diluição futura
- preço caiu 29% em 30d enquanto as fees subiram: possível desconexão entre preço e uso
- market cap é 0.01× o TVL

**Catalisadores**
- Confirmados: nenhum verificado ainda
- Especulativos: nenhum identificado pelos dados

**Bear case**
- receita de protocolos DeFi acompanha volume e preço do mercado: num mercado de baixa, as fees caem junto e o P/S "barato" deixa de ser barato
- liquidez em perps de altcoin some rápido em quedas fortes; stops podem executar bem pior que o preço do stop

**O que invalida a tese**
- fees de 30d abaixo de US$ 34.7 mi (−30% do atual)
- receita para holders vai a zero (fim de buyback/burn/fee share)
- TVL abaixo de US$ 11.28 bi (−30% do atual)
- unlock acima de 5% do supply circulante nos próximos 30 dias sem absorção (conferir manualmente)

**Pendente (manual)**
- [ ] cronograma de unlocks dos próximos 90 dias (fonte: site do projeto ou Tokenomist)
- [ ] concentração dos top 10 / top 100 holders (explorer da chain)
- [ ] usuários ativos diários (dashboard do projeto, Dune ou Token Terminal)
- [ ] catalisadores confirmados com link e data (anúncios oficiais, governança)

### 2. NEAR Protocol (NEARUSDT) — pontuação 5.61

| métrica | valor |
|---|---|
| market cap | US$ 3.90 bi |
| FDV | US$ 3.90 bi |
| float (mcap/FDV) | 100% |
| fees 30d | US$ 8.1 mi |
| receita 30d | US$ 1.7 mi |
| receita holders 30d | US$ 1.6 mi |
| P/S anual | 192.3× |
| P/F anual | 39.9× |
| TVL | US$ 257.9 mi |
| retorno 30d | -31.1% |
| funding 8h | 0.0070% |
| volume perp 24h | US$ 179.1 mi |

**Tese**
- valor chega ao token: US$ 1.6 mi para holders em 30d (buyback, burn ou fee share)
- 100% do FDV já circula: pouca diluição futura
- fees de 30d cresceram 30% sobre os 30d anteriores
- preço caiu 31% em 30d enquanto as fees subiram: possível desconexão entre preço e uso

**Catalisadores**
- Confirmados: nenhum verificado ainda
- Especulativos: continuação do crescimento de uso visto nas fees

**Bear case**
- receita de protocolos DeFi acompanha volume e preço do mercado: num mercado de baixa, as fees caem junto e o P/S "barato" deixa de ser barato
- liquidez em perps de altcoin some rápido em quedas fortes; stops podem executar bem pior que o preço do stop

**O que invalida a tese**
- fees de 30d abaixo de US$ 5.7 mi (−30% do atual)
- receita para holders vai a zero (fim de buyback/burn/fee share)
- TVL abaixo de US$ 180.5 mi (−30% do atual)
- unlock acima de 5% do supply circulante nos próximos 30 dias sem absorção (conferir manualmente)

**Pendente (manual)**
- [ ] cronograma de unlocks dos próximos 90 dias (fonte: site do projeto ou Tokenomist)
- [ ] concentração dos top 10 / top 100 holders (explorer da chain)
- [ ] usuários ativos diários (dashboard do projeto, Dune ou Token Terminal)
- [ ] catalisadores confirmados com link e data (anúncios oficiais, governança)

### 3. Venice Token (VVVUSDT) — pontuação 4.08

| métrica | valor |
|---|---|
| market cap | US$ 1.28 bi |
| FDV | US$ 2.11 bi |
| float (mcap/FDV) | 61% |
| fees 30d | US$ 1.2 mi |
| receita 30d | US$ 1.2 mi |
| receita holders 30d | US$ 1.2 mi |
| P/S anual | 91.1× |
| P/F anual | 91.1× |
| TVL | ? |
| retorno 30d | 16.5% |
| funding 8h | 0.0050% |
| volume perp 24h | US$ 31.8 mi |

**Tese**
- valor chega ao token: US$ 1.2 mi para holders em 30d (buyback, burn ou fee share)
- fees de 30d cresceram 14% sobre os 30d anteriores

**Catalisadores**
- Confirmados: nenhum verificado ainda
- Especulativos: continuação do crescimento de uso visto nas fees

**Bear case**
- receita de protocolos DeFi acompanha volume e preço do mercado: num mercado de baixa, as fees caem junto e o P/S "barato" deixa de ser barato
- liquidez em perps de altcoin some rápido em quedas fortes; stops podem executar bem pior que o preço do stop

**O que invalida a tese**
- fees de 30d abaixo de US$ 821.219 (−30% do atual)
- receita para holders vai a zero (fim de buyback/burn/fee share)
- unlock acima de 5% do supply circulante nos próximos 30 dias sem absorção (conferir manualmente)

**Pendente (manual)**
- [ ] cronograma de unlocks dos próximos 90 dias (fonte: site do projeto ou Tokenomist)
- [ ] concentração dos top 10 / top 100 holders (explorer da chain)
- [ ] usuários ativos diários (dashboard do projeto, Dune ou Token Terminal)
- [ ] catalisadores confirmados com link e data (anúncios oficiais, governança)

### 4. Hyperliquid (HYPEUSDT) — pontuação 4.05

| métrica | valor |
|---|---|
| market cap | US$ 15.67 bi |
| FDV | US$ 62.64 bi |
| float (mcap/FDV) | 25% |
| fees 30d | US$ 101.6 mi |
| receita 30d | US$ 77.4 mi |
| receita holders 30d | US$ 77.4 mi |
| P/S anual | 16.9× |
| P/F anual | 12.9× |
| TVL | US$ 7.51 bi |
| retorno 30d | -29.0% |
| funding 8h | 0.0050% |
| volume perp 24h | US$ 418.6 mi |

**Tese**
- P/S anualizado 16.9×, entre os mais baratos do grupo
- valor chega ao token: US$ 77.4 mi para holders em 30d (buyback, burn ou fee share)
- fees de 30d cresceram 21% sobre os 30d anteriores
- preço caiu 29% em 30d enquanto as fees subiram: possível desconexão entre preço e uso

**Catalisadores**
- Confirmados: nenhum verificado ainda
- Especulativos: continuação do crescimento de uso visto nas fees

**Bear case**
- só 25% do FDV circula: unlocks futuros podem pressionar o preço
- receita de protocolos DeFi acompanha volume e preço do mercado: num mercado de baixa, as fees caem junto e o P/S "barato" deixa de ser barato
- liquidez em perps de altcoin some rápido em quedas fortes; stops podem executar bem pior que o preço do stop

**O que invalida a tese**
- fees de 30d abaixo de US$ 71.2 mi (−30% do atual)
- receita para holders vai a zero (fim de buyback/burn/fee share)
- TVL abaixo de US$ 5.25 bi (−30% do atual)
- unlock acima de 5% do supply circulante nos próximos 30 dias sem absorção (conferir manualmente)

**Pendente (manual)**
- [ ] cronograma de unlocks dos próximos 90 dias (fonte: site do projeto ou Tokenomist)
- [ ] concentração dos top 10 / top 100 holders (explorer da chain)
- [ ] usuários ativos diários (dashboard do projeto, Dune ou Token Terminal)
- [ ] catalisadores confirmados com link e data (anúncios oficiais, governança)

### 5. Pons (PONSUSDT) — pontuação 4.03

| métrica | valor |
|---|---|
| market cap | US$ 72.9 mi |
| FDV | US$ 72.9 mi |
| float (mcap/FDV) | 100% |
| fees 30d | US$ 4.7 mi |
| receita 30d | US$ 697.696 |
| receita holders 30d | US$ 570.972 |
| P/S anual | 8.7× |
| P/F anual | 1.3× |
| TVL | ? |
| retorno 30d | -54.1% |
| funding 8h | 0.0050% |
| volume perp 24h | US$ 22.4 mi |

**Tese**
- P/S anualizado 8.7×, entre os mais baratos do grupo
- valor chega ao token: US$ 570.972 para holders em 30d (buyback, burn ou fee share)
- 100% do FDV já circula: pouca diluição futura

**Catalisadores**
- Confirmados: nenhum verificado ainda
- Especulativos: nenhum identificado pelos dados

**Bear case**
- fees de 30d caíram 74% sobre os 30d anteriores
- receita de protocolos DeFi acompanha volume e preço do mercado: num mercado de baixa, as fees caem junto e o P/S "barato" deixa de ser barato
- liquidez em perps de altcoin some rápido em quedas fortes; stops podem executar bem pior que o preço do stop

**O que invalida a tese**
- fees de 30d abaixo de US$ 3.3 mi (−30% do atual)
- receita para holders vai a zero (fim de buyback/burn/fee share)
- unlock acima de 5% do supply circulante nos próximos 30 dias sem absorção (conferir manualmente)

**Pendente (manual)**
- [ ] cronograma de unlocks dos próximos 90 dias (fonte: site do projeto ou Tokenomist)
- [ ] concentração dos top 10 / top 100 holders (explorer da chain)
- [ ] usuários ativos diários (dashboard do projeto, Dune ou Token Terminal)
- [ ] catalisadores confirmados com link e data (anúncios oficiais, governança)

### 6. TRON (TRXUSDT) — pontuação 3.92

| métrica | valor |
|---|---|
| market cap | US$ 28.43 bi |
| FDV | US$ 28.43 bi |
| float (mcap/FDV) | 100% |
| fees 30d | US$ 23.1 mi |
| receita 30d | US$ 23.1 mi |
| receita holders 30d | US$ 23.1 mi |
| P/S anual | 102.7× |
| P/F anual | 102.7× |
| TVL | ? |
| retorno 30d | -10.5% |
| funding 8h | -0.0010% |
| volume perp 24h | US$ 30.9 mi |

**Tese**
- valor chega ao token: US$ 23.1 mi para holders em 30d (buyback, burn ou fee share)
- 100% do FDV já circula: pouca diluição futura

**Catalisadores**
- Confirmados: nenhum verificado ainda
- Especulativos: nenhum identificado pelos dados

**Bear case**
- receita de protocolos DeFi acompanha volume e preço do mercado: num mercado de baixa, as fees caem junto e o P/S "barato" deixa de ser barato
- liquidez em perps de altcoin some rápido em quedas fortes; stops podem executar bem pior que o preço do stop

**O que invalida a tese**
- fees de 30d abaixo de US$ 16.1 mi (−30% do atual)
- receita para holders vai a zero (fim de buyback/burn/fee share)
- unlock acima de 5% do supply circulante nos próximos 30 dias sem absorção (conferir manualmente)

**Pendente (manual)**
- [ ] cronograma de unlocks dos próximos 90 dias (fonte: site do projeto ou Tokenomist)
- [ ] concentração dos top 10 / top 100 holders (explorer da chain)
- [ ] usuários ativos diários (dashboard do projeto, Dune ou Token Terminal)
- [ ] catalisadores confirmados com link e data (anúncios oficiais, governança)

### 7. Aave (AAVEUSDT) — pontuação 3.89

| métrica | valor |
|---|---|
| market cap | US$ 1.43 bi |
| FDV | US$ 1.48 bi |
| float (mcap/FDV) | 97% |
| fees 30d | US$ 44.6 mi |
| receita 30d | US$ 7.0 mi |
| receita holders 30d | 0 |
| P/S anual | 16.9× |
| P/F anual | 2.7× |
| TVL | US$ 16.63 bi |
| retorno 30d | -26.2% |
| funding 8h | 0.0089% |
| volume perp 24h | US$ 47.1 mi |

**Tese**
- 97% do FDV já circula: pouca diluição futura
- fees de 30d cresceram 18% sobre os 30d anteriores
- preço caiu 26% em 30d enquanto as fees subiram: possível desconexão entre preço e uso
- market cap é 0.09× o TVL

**Catalisadores**
- Confirmados: nenhum verificado ainda
- Especulativos: continuação do crescimento de uso visto nas fees

**Bear case**
- nenhuma receita para holders registrada: o token pode não capturar o valor do protocolo
- receita de protocolos DeFi acompanha volume e preço do mercado: num mercado de baixa, as fees caem junto e o P/S "barato" deixa de ser barato
- liquidez em perps de altcoin some rápido em quedas fortes; stops podem executar bem pior que o preço do stop

**O que invalida a tese**
- fees de 30d abaixo de US$ 31.3 mi (−30% do atual)
- TVL abaixo de US$ 11.64 bi (−30% do atual)
- unlock acima de 5% do supply circulante nos próximos 30 dias sem absorção (conferir manualmente)

**Pendente (manual)**
- [ ] cronograma de unlocks dos próximos 90 dias (fonte: site do projeto ou Tokenomist)
- [ ] concentração dos top 10 / top 100 holders (explorer da chain)
- [ ] usuários ativos diários (dashboard do projeto, Dune ou Token Terminal)
- [ ] catalisadores confirmados com link e data (anúncios oficiais, governança)

### 8. Lista DAO (LISTAUSDT) — pontuação 3.87

| métrica | valor |
|---|---|
| market cap | US$ 41.4 mi |
| FDV | US$ 76.6 mi |
| float (mcap/FDV) | 54% |
| fees 30d | US$ 1.2 mi |
| receita 30d | US$ 378.168 |
| receita holders 30d | US$ 15.273 |
| P/S anual | 9.1× |
| P/F anual | 2.9× |
| TVL | US$ 1.39 bi |
| retorno 30d | 23.3% |
| funding 8h | 0.0008% |
| volume perp 24h | US$ 63.4 mi |

**Tese**
- P/S anualizado 9.1×, entre os mais baratos do grupo
- valor chega ao token: US$ 15.273 para holders em 30d (buyback, burn ou fee share)
- market cap é 0.03× o TVL

**Catalisadores**
- Confirmados: nenhum verificado ainda
- Especulativos: nenhum identificado pelos dados

**Bear case**
- receita de protocolos DeFi acompanha volume e preço do mercado: num mercado de baixa, as fees caem junto e o P/S "barato" deixa de ser barato
- liquidez em perps de altcoin some rápido em quedas fortes; stops podem executar bem pior que o preço do stop

**O que invalida a tese**
- fees de 30d abaixo de US$ 823.100 (−30% do atual)
- receita para holders vai a zero (fim de buyback/burn/fee share)
- TVL abaixo de US$ 971.4 mi (−30% do atual)
- unlock acima de 5% do supply circulante nos próximos 30 dias sem absorção (conferir manualmente)

**Pendente (manual)**
- [ ] cronograma de unlocks dos próximos 90 dias (fonte: site do projeto ou Tokenomist)
- [ ] concentração dos top 10 / top 100 holders (explorer da chain)
- [ ] usuários ativos diários (dashboard do projeto, Dune ou Token Terminal)
- [ ] catalisadores confirmados com link e data (anúncios oficiais, governança)

### 9. Lighter (LITUSDT) — pontuação 3.21

| métrica | valor |
|---|---|
| market cap | US$ 714.2 mi |
| FDV | US$ 2.80 bi |
| float (mcap/FDV) | 25% |
| fees 30d | US$ 7.4 mi |
| receita 30d | US$ 5.7 mi |
| receita holders 30d | US$ 3.7 mi |
| P/S anual | 10.4× |
| P/F anual | 8.1× |
| TVL | US$ 690.6 mi |
| retorno 30d | 1.7% |
| funding 8h | 0.0050% |
| volume perp 24h | US$ 39.8 mi |

**Tese**
- P/S anualizado 10.4×, entre os mais baratos do grupo
- valor chega ao token: US$ 3.7 mi para holders em 30d (buyback, burn ou fee share)
- fees de 30d cresceram 22% sobre os 30d anteriores

**Catalisadores**
- Confirmados: nenhum verificado ainda
- Especulativos: continuação do crescimento de uso visto nas fees

**Bear case**
- só 25% do FDV circula: unlocks futuros podem pressionar o preço
- receita de protocolos DeFi acompanha volume e preço do mercado: num mercado de baixa, as fees caem junto e o P/S "barato" deixa de ser barato
- liquidez em perps de altcoin some rápido em quedas fortes; stops podem executar bem pior que o preço do stop

**O que invalida a tese**
- fees de 30d abaixo de US$ 5.2 mi (−30% do atual)
- receita para holders vai a zero (fim de buyback/burn/fee share)
- TVL abaixo de US$ 483.4 mi (−30% do atual)
- unlock acima de 5% do supply circulante nos próximos 30 dias sem absorção (conferir manualmente)

**Pendente (manual)**
- [ ] cronograma de unlocks dos próximos 90 dias (fonte: site do projeto ou Tokenomist)
- [ ] concentração dos top 10 / top 100 holders (explorer da chain)
- [ ] usuários ativos diários (dashboard do projeto, Dune ou Token Terminal)
- [ ] catalisadores confirmados com link e data (anúncios oficiais, governança)

### 10. Chainlink (LINKUSDT) — pontuação 2.76

| métrica | valor |
|---|---|
| market cap | US$ 7.07 bi |
| FDV | US$ 9.21 bi |
| float (mcap/FDV) | 77% |
| fees 30d | US$ 4.6 mi |
| receita 30d | US$ 4.4 mi |
| receita holders 30d | US$ 4.4 mi |
| P/S anual | 134.8× |
| P/F anual | 128.0× |
| TVL | US$ 1.64 bi |
| retorno 30d | -16.5% |
| funding 8h | 0.0057% |
| volume perp 24h | US$ 106.7 mi |

**Tese**
- valor chega ao token: US$ 4.4 mi para holders em 30d (buyback, burn ou fee share)

**Catalisadores**
- Confirmados: nenhum verificado ainda
- Especulativos: nenhum identificado pelos dados

**Bear case**
- receita de protocolos DeFi acompanha volume e preço do mercado: num mercado de baixa, as fees caem junto e o P/S "barato" deixa de ser barato
- liquidez em perps de altcoin some rápido em quedas fortes; stops podem executar bem pior que o preço do stop

**O que invalida a tese**
- fees de 30d abaixo de US$ 3.2 mi (−30% do atual)
- receita para holders vai a zero (fim de buyback/burn/fee share)
- TVL abaixo de US$ 1.15 bi (−30% do atual)
- unlock acima de 5% do supply circulante nos próximos 30 dias sem absorção (conferir manualmente)

**Pendente (manual)**
- [ ] cronograma de unlocks dos próximos 90 dias (fonte: site do projeto ou Tokenomist)
- [ ] concentração dos top 10 / top 100 holders (explorer da chain)
- [ ] usuários ativos diários (dashboard do projeto, Dune ou Token Terminal)
- [ ] catalisadores confirmados com link e data (anúncios oficiais, governança)


## Como isso entra no robô

- `research/watchlist.json` = os 8 majors do backtest + estes finalistas. Em paper, o robô opera todos. Em live, só os que o operador marcar `"approvedForLive": true`.
- O Reflexo decide entradas por candle com base em preço, volatilidade e funding; a tese fundamental decide **o que** observar, não **quando** entrar.
