# Auditoria de traders para cópia (paper)

Gerado em 2026-11-29T22:17:01.194Z por `npm run copy-audit`. Dinheiro fictício. Não é recomendação de investimento.

- **Seleção:** 2026-06-02 a 2026-09-30. Regra fixa: ≥ 20 cópias, P&L da cópia > 0, drawdown ≤ 30%.
- **Teste:** 2026-09-30 a 2026-11-29. Não foi usado para decidir; mostra o que aconteceu depois.
- Banca de US$ 5000 por trader, compra típica dele vira ~US$ 25 sua, atraso 60 s, taxa 0.5%, filtros de qualidade ligados.

**Resultado:** 4 de 9 aprovados na seleção; 3 deles ficaram positivos no teste. Entre os reprovados, 5 ficaram positivos no teste. P&L médio no teste: aprovados +4057, reprovados +5160.

| trader | trades (sel/teste) | seleção: P&L / DD / cópias | veredito | teste: P&L / DD / cópias |
|---|---|---|---|---|
| TBill1 | 8933/4288 | −2485 / 50% / 734 | ❌ P&L da cópia na seleção -2485; drawdown 50% > 30% | +151 / 28% / 1032 |
| lhui | 0/1384 | +0 / 0% / 0 | ❌ só 0 cópias na seleção (mín. 20); P&L da cópia na seleção 0 | +89 / 7% / 290 |
| Betyourself | 4753/5331 | +1118 / 4% / 355 | ✅ aprovado | +10115 / 6% / 4358 |
| smellyEllie | 11043/5733 | +8919 / 16% / 5513 | ✅ aprovado | −225 / 17% / 1875 |
| Smallcoins | 20785/4910 | −229 / 27% / 1192 | ❌ P&L da cópia na seleção -229 | +5961 / 5% / 1052 |
| tuesdaycoffee | 0/814 | +0 / 0% / 0 | ❌ só 0 cópias na seleção (mín. 20); P&L da cópia na seleção 0 | +51 / 0% / 334 |
| User982751655 | 2220/972 | +2107 / 5% / 854 | ✅ aprovado | +5904 / 10% / 603 |
| Robbb | 6003/2058 | +2276 / 8% / 1258 | ✅ aprovado | +435 / 3% / 333 |
| Berkaja | 463/1009 | −1758 / 37% / 129 | ❌ P&L da cópia na seleção -1758; drawdown 37% > 30% | +19548 / 16% / 564 |
