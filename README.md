# crypto-agent

Agente de trading cripto autônomo para Binance USDT-M perpétuos, candles de 15 min, custo zero.

- **Cérebro** (offline): pesquisa de regime e screener de setups assimétricos (`npm run research`), backtest walk-forward e treino (`npm run backtest`), revisão noturna.
- **Reflexo** (por candle): modelo local que devolve `regime`, `direction`, `toxic_flow`, `setup_quality`; o código decide `risk_state`, gate, tamanho (Kelly ¼) e ordens.

Painel ao vivo: **http://localhost:8787**, que sobe junto com o agente (`npm run agent`).

Documentos: [SPEC.md](SPEC.md) · [ARCHITECTURE.md](ARCHITECTURE.md) · [PLAN.md](PLAN.md) · [RUN.md](RUN.md) (como operar) · [reports/backtest.md](reports/backtest.md) · [reports/review.md](reports/review.md) · [research/REPORT.md](research/REPORT.md)

Estado: paper trading. Sem edge demonstrado; live travado.
