# Revisão adversarial (Fase 5)

Data: 2026-11-29. Escopo: todo o código em `src/`, o backtest e o loop ao vivo.
Método: reler cada caminho que mexe com dinheiro procurando o jeito de ele falhar, e testar cada achado.

## Estado das verificações

| Verificação | Resultado |
|---|---|
| Testes | 111 passando (`npm test`) |
| Typecheck | limpo (`npm run typecheck`) |
| Cobertura de `src/risk` e `src/decision` | 100% de linhas e de ramos |
| Lookahead | teste dedicado: features no candle *i* são idênticas com a série cortada em *i* |
| Purge do walk-forward | teste dedicado: nenhum rótulo de treino alcança a janela de teste |
| Ciclo ao vivo (paper-sim, dados reais) | rodou com 17 ativos, todos em hold, journal e revisão noturna gravados |
| Binance Demo Trading | **verificado em 2026-11-29** com `npm run demo-smoke`: entrada a mercado, stop e alvo como algo orders, leitura de volta, cancelamento, recolocação, saída reduce-only, conta zerada. Um ciclo completo do agente em demo rodou com 16 ativos |
| Binance live | não verificado (mesmo código do demo, outro host; exige as 3 travas) |

## Achados corrigidos

| # | Severidade | Achado | Correção |
|---|---|---|---|
| 1 | Alta | A calibração isotônica ajustava as caudas com poucas amostras. No backtest, faixas previstas em 78% acertavam 34%. Com Kelly, isso dimensionaria posições grandes em sinais ruins. | Blocos com amostra mínima (`fitIsotonic(..., minBlock)`); teste com cauda "sortuda" |
| 2 | Alta | O `setup_quality` dava 2 pontos ao lado contra a tendência (recuo e espaço contavam para os dois lados), o que passaria no gate ≥ 2 sem tendência nenhuma. | O recuo só conta se a EMA20 inclina a favor do trade; teste |
| 3 | Média | Na reconciliação, se a leitura das ordens condicionais da Binance falhasse, o código colocaria um stop novo a cada ciclo, acumulando ordens duplicadas. | Reconciliação cancela e recoloca stop **e** alvo juntos; teste |
| 4 | Média | O loop ao vivo calculava EMA200 e média de ATR de 7 dias com ~800 candles; o backtest usava 18 meses. As features ao vivo divergiam um pouco das de treino. | O loop busca 1.499 candles (uma requisição) |
| 5 | Baixa | Um ramo do gate (posição short + sinal long qualificado) não tinha teste. | Teste adicionado; 100% de ramos |

## Achados abertos (aceitos, com motivo)

| # | Risco | Por que não foi corrigido agora | O que mitiga |
|---|---|---|---|
| A | ~~`BinanceExchange` nunca falou com a exchange~~ **Resolvido no demo.** O teste no Demo Trading achou um bug real: um ativo que a exchange não lista (PONSUSDT no demo) derrubava o agente inteiro na inicialização. Agora ele é ignorado com aviso. O host live continua sem teste real | — | Live tem 3 travas |
| B | **O modelo não tem edge.** Skill fora da amostra de −0,8% (long) e −1,4% (short) contra a taxa base; com o limiar de 0,80 ele não opera. | Não é bug; é o resultado honesto. Forçar parâmetros até dar lucro seria overfitting | Live continua travado; o journal mede a calibração ao vivo toda noite |
| C | Se um ativo sai da watchlist com posição aberta, ele só sai por stop/alvo (sem stop de tempo). | Caso raro; o stop protege | Reconciliação continua garantindo stop e alvo |
| D | Na saída, se a primeira tentativa der timeout mas executar, a segunda é recusada (mesmo clientOrderId) e gera um alerta de erro falso. | Prefere-se um alerta falso a uma ordem duplicada | O ciclo seguinte reconcilia e fecha o registro |
| E | Sem dados macro (DXY, juros, FOMC/CPI) e sem unlocks/holders automáticos. | Não há fonte grátis confiável | Campos manuais em `research/manual.json` |
| F | No Windows, se o PC suspender, o loop para. | Mudar energia do sistema é decisão do operador | RUN.md explica como evitar e como usar uma VM grátis |

## Veredito

Nenhum achado crítico aberto na lógica de risco, gate, sizing e ciclo. O sistema está pronto para **paper trading 24/7**. Não está pronto para dinheiro real: falta verificar a integração com a Binance (A) e, principalmente, falta edge (B).
