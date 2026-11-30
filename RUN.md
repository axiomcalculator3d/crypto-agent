# Como operar o agente

Tudo aqui é grátis. Comandos rodam no PowerShell dentro da pasta do projeto.

## Situação hoje

- **Modo:** paper-sim (dados reais da Binance, dinheiro simulado, nenhuma chave necessária)
- **Edge:** nenhum demonstrado no backtest ([reports/backtest.md](reports/backtest.md)). Com o limiar de 0,80 o agente não abre posições; ele avalia todo candle e grava tudo para medir se o modelo melhora.
- **Live:** travado. Não ligue sem edge comprovado em paper/demo.

## Comandos

| O que | Comando |
|---|---|
| Rodar o agente 24/7 | `npm run agent` |
| Rodar um ciclo só (teste) | `npm run agent -- --once` |
| Atualizar pesquisa de mercado e watchlist | `npm run research` |
| Baixar dados e refazer backtest + modelo | `npm run fetch` e depois `npm run backtest` |
| Conferir as fontes de dados | `npm run probe` |
| Testes | `npm test` |
| Liberar o kill switch (depois de ler a revisão) | `npm run reset-kill -- paper-sim --confirm` |

Deixe o agente rodando numa janela do PowerShell. Ele imprime uma linha por ciclo (a cada 15 min). Para parar: Ctrl+C (termina o ciclo atual e sai).

## Painel

Abra **http://localhost:8787** no navegador. Ele sobe junto com o agente (a tarefa agendada) e é somente leitura: nunca envia ordens e só aceita conexões do próprio PC.

- **Abas:** Paper-sim, Demo, Exercício e Live (cada uma lê o seu journal)
- **Topo:** se o agente está rodando, o estado de risco e quanto falta para o próximo ciclo
- **Números:** equity, resultado do dia contra o limite de 3%, drawdown contra o kill de 10%, posições, trades, decisões das últimas 24 h
- **Equity:** um ponto por ciclo
- **Posições abertas:** gráfico de preço de 15 min com a entrada, o stop e o alvo, mais o P&L ao vivo em USDT e em R
- **O que o Reflexo está vendo:** para cada ativo, o regime, as probabilidades de long, short e neutro, a confiança contra o limiar, o setup, o fluxo tóxico, a ação e o motivo
- **Trades fechados, avisos e erros, pesquisa** (regime e watchlist)

Para abrir o painel sem o agente: `npm run dashboard`.

## Cópia de carteira do Polymarket (paper)

O agente também copia, só no papel, as carteiras do Polymarket listadas em `COPY_WALLETS` no `.env`. Nenhuma ordem é enviada.

- **Ao vivo:** a cada 30 s ele confere se a carteira fez um trade novo. Se fez, copia 2% do valor (`COPY_RATIO`), com no máximo 5% da banca (`COPY_BANKROLL`, padrão 5.000) por trade, pelo livro de ofertas real naquele momento. Vendas são copiadas na mesma proporção que o trader vendeu. Quando o mercado resolve, ganhadores pagam $1 e perdedores $0. Só copia trades **novos**, feitos depois que começou a seguir.
- **Simulação do histórico:** `npm run copy-backfill -- 0xCARTEIRA` reproduz todos os trades da carteira com 60 s de atraso, preço nunca melhor que o do trader, 0,5¢ de spread e a taxa de 0,5% do Polycopy. O resultado sai em `reports/copy-<carteira>.md`.
- **Auditoria de candidatos:** `npm run copy-audit` lê `config/copy-candidates.json` e simula a cópia de cada carteira nos últimos 180 dias. Os 120 dias mais antigos são a **seleção**: aprova quem fez ≥ 20 cópias, P&L > 0 e drawdown ≤ 30%. Os 60 dias finais são o **teste**: não entram na decisão, só mostram o que aconteceu depois. Resultado em `reports/copy-audit.md`.
- **Custos simulados:** atraso de 60 s, preço nunca melhor que o do trader + 0,5¢, taxa de 0,5% do Polycopy, taxa de taker do Polymarket (5% × p × (1−p) por cota em esportes e na maioria das categorias, 1% em cripto). Mercados pagam $1/$0 na data em que resolveram.
- **Filtros de qualidade** (simulação e ao vivo): pula a compra se o preço andou mais de 2¢, se o preço está fora de 3¢–97¢, se passa de 10% da banca num mercado, ou se a cópia caiu 30% do pico.
- **Painel:** aba **Polymarket** em http://localhost:8787
- **Seguir outra carteira:** acrescente o endereço em `COPY_WALLETS` (separe com vírgula), rode o `copy-backfill` dela e reinicie o agente.
- **Proporção por carteira:** `0xCARTEIRA:0.52` copia 52% de cada trade daquela carteira; sem `:` vale o `COPY_RATIO`. Os 4 aprovados na auditoria usam a proporção dela (≈ US$ 25 por trade típico do trader). Cada carteira tem a sua banca fictícia de `COPY_BANKROLL`.

## O que olhar

- `state/heartbeat.json` — último ciclo: hora, equity, estado de risco
- `review/AAAA-MM-DD-<modo>.md` — revisão de cada dia (escrita depois de 00:00 UTC): trades, calibração ao vivo, propostas, erros
- `research/REPORT.md` — regime de mercado e os finalistas com tese, bear case e invalidação
- `reports/backtest.md` — o backtest walk-forward

## Rotina sugerida

- **Diário:** abrir a revisão do dia anterior.
- **Semanal:** `npm run research` (atualiza finalistas) e `npm run fetch` + `npm run backtest` (retreina o modelo com dados novos). O backtest nunca muda o limiar sozinho: se outro limiar provar valor, ele grava `config/agent.proposed.json` e avisa no relatório. Você decide se copia sobre `config/agent.json`.
- **Preencher à mão** `research/manual.json` para os finalistas que te interessarem (unlocks, holders, catalisadores com link).

## Tarefa agendada "CryptoAgent" (já registrada)

O agente inicia sozinho quando você faz logon no Windows, sem janela, e grava a saída em `state/agent.log`. Ele reinicia até 3 vezes se cair. Só roda um agente por vez (`state/agent.lock`); um segundo `npm run agent` sai sozinho.

| O que | Comando (PowerShell) |
|---|---|
| Ver se está rodando | `Get-ScheduledTask CryptoAgent` |
| Parar agora | `powershell -ExecutionPolicy Bypass -File .\stop-agent.ps1` (só `Stop-ScheduledTask` não basta: o node continua rodando) |
| Iniciar agora | `Start-ScheduledTask CryptoAgent` |
| Remover o início automático | `Unregister-ScheduledTask CryptoAgent -Confirm:$false` |
| Ver o log | `Get-Content state\agent.log -Tail 20 -Encoding utf8` |

Depois de mudar `.env`, `config/agent.json`, o modelo ou a watchlist, pare (`stop-agent.ps1`) e inicie a tarefa para o agente reler.

## 24/7 de verdade

O loop para se o PC suspender. Opções grátis:

1. **Seu PC:** Configurações → Sistema → Energia → "Quando conectado, colocar o dispositivo em suspensão após" = Nunca. Rode `npm run agent` numa janela que fica aberta. Para iniciar sozinho ao ligar o PC, use o arquivo `start-agent.cmd` no Agendador de Tarefas do Windows (gatilho "Ao fazer logon").
2. **VM grátis na nuvem** (ex.: Oracle Cloud Always Free): instale Node 24, copie a pasta (sem `node_modules`), rode `npm install` e `npm run agent` com `pm2` ou `systemd`.

## Modo demo (Binance Demo Trading, grátis)

Serve para verificar a integração real com a Binance (ordens, stop e alvo como algo orders) antes de qualquer dinheiro real.

Já configurado: a chave `crypto-agent-demo` está no `.env` e a integração passou no teste em 2026-11-29.

- Testar ordens de ponta a ponta (abre e fecha 0,001 BTC fictício): `npm run demo-smoke`
- Um ciclo do agente em demo, sem mexer no agendado: `$env:MODE='demo'; npm run agent -- --once; Remove-Item Env:MODE`
- Rodar o agendado em demo: troque `MODE=paper-sim` por `MODE=demo` no `.env`, pare com `stop-agent.ps1` e inicie com `Start-ScheduledTask CryptoAgent`.
- Saldo fictício zerado? No site demo: Assets → Futures → **Reset Asset**.
- Journal do demo: `state/journal-demo.sqlite` (separado do paper-sim).

## Modo live (dinheiro real) — três travas

O agente só usa dinheiro real se as três estiverem presentes; faltando qualquer uma, ele cai para demo/paper e avisa.

1. `.env`: `MODE=live` e `LIVE_CONFIRM=EU_ENTENDO_O_RISCO`
2. `.env`: `BINANCE_API_KEY` e `BINANCE_API_SECRET` de uma chave **só com trading de futuros, sem saque, com IP restrito**. O agente recusa rodar se a chave puder sacar.
3. Um arquivo `live.approved` na pasta com a data de hoje (ex.: `2026-12-30`). Ele vale até essa data; depois precisa ser renovado.

Isto não é recomendação de investimento. Perps com alavancagem podem perder mais rápido do que o loop reage.
