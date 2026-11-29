/** Pure scoring of asymmetric setups from fundamentals. No I/O. */

export interface Candidate {
  symbol: string; // Binance perp, e.g. AAVEUSDT
  base: string; // AAVE
  name: string;
  geckoId: string | null;
  quoteVolume24h: number;
  fundingRate8h: number; // fraction
  mcap: number | null;
  fdv: number | null;
  circulating: number | null;
  totalSupply: number | null;
  maxSupply: number | null;
  ret30dPct: number | null;
  ret7dPct: number | null;
  /** DefiLlama, summed over the protocol family (null when not a DeFi protocol on DefiLlama). */
  tvl: number | null;
  tvlChange7dPct: number | null;
  fees30d: number | null;
  feesPrev30d: number | null;
  revenue30d: number | null;
  holdersRevenue30d: number | null;
  category: string | null;
  llamaGroup: string | null;
}

export interface Scored extends Candidate {
  floatPct: number | null;
  psAnnual: number | null;
  pfAnnual: number | null;
  feeGrowthPct: number | null;
  mcapToTvl: number | null;
  score: number;
  strengths: string[];
  weaknesses: string[];
}

const usd = (x: number) =>
  x >= 1e9 ? `US$ ${(x / 1e9).toFixed(2)} bi` : x >= 1e6 ? `US$ ${(x / 1e6).toFixed(1)} mi` : `US$ ${Math.round(x).toLocaleString("pt-BR")}`;

export function scoreCandidates(cands: Candidate[]): Scored[] {
  const enriched = cands
    .filter((c) => c.mcap && c.mcap > 0 && c.revenue30d !== null && c.revenue30d > 0)
    .map((c) => {
      const mcap = c.mcap!;
      const floatPct = c.fdv && c.fdv > 0 ? (mcap / c.fdv) * 100 : null;
      const psAnnual = mcap / (c.revenue30d! * 12);
      const pfAnnual = c.fees30d && c.fees30d > 0 ? mcap / (c.fees30d * 12) : null;
      const feeGrowthPct = c.fees30d && c.feesPrev30d && c.feesPrev30d > 0 ? (c.fees30d / c.feesPrev30d - 1) * 100 : null;
      const mcapToTvl = c.tvl && c.tvl > 0 ? mcap / c.tvl : null;
      return { ...c, floatPct, psAnnual, pfAnnual, feeGrowthPct, mcapToTvl };
    });
  // cheapness = percentile rank of P/S (lower is cheaper)
  const ps = enriched.map((e) => e.psAnnual).sort((a, b) => a - b);
  return enriched
    .map((e) => {
      const s: string[] = [];
      const w: string[] = [];
      let score = 0;
      const rank = ps.indexOf(e.psAnnual) / Math.max(1, ps.length - 1);
      score += (1 - rank) * 3;
      if (rank <= 0.33) s.push(`P/S anualizado ${e.psAnnual.toFixed(1)}×, entre os mais baratos do grupo`);
      if (rank >= 0.67) w.push(`P/S anualizado ${e.psAnnual.toFixed(1)}×, entre os mais caros do grupo`);
      if ((e.holdersRevenue30d ?? 0) > 0) {
        score += 1.5;
        s.push(`valor chega ao token: ${usd(e.holdersRevenue30d!)} para holders em 30d (buyback, burn ou fee share)`);
      } else {
        score -= 1;
        w.push("nenhuma receita para holders registrada: o token pode não capturar o valor do protocolo");
      }
      if (e.floatPct !== null) {
        if (e.floatPct >= 80) {
          score += 1;
          s.push(`${e.floatPct.toFixed(0)}% do FDV já circula: pouca diluição futura`);
        } else if (e.floatPct < 50) {
          score -= 1.5;
          w.push(`só ${e.floatPct.toFixed(0)}% do FDV circula: unlocks futuros podem pressionar o preço`);
        }
      }
      if (e.feeGrowthPct !== null) {
        if (e.feeGrowthPct > 10) {
          score += 1;
          s.push(`fees de 30d cresceram ${e.feeGrowthPct.toFixed(0)}% sobre os 30d anteriores`);
        } else if (e.feeGrowthPct < -20) {
          score -= 1;
          w.push(`fees de 30d caíram ${Math.abs(e.feeGrowthPct).toFixed(0)}% sobre os 30d anteriores`);
        }
      }
      if (e.ret30dPct !== null && e.feeGrowthPct !== null && e.ret30dPct < -10 && e.feeGrowthPct > 0) {
        score += 1;
        s.push(`preço caiu ${Math.abs(e.ret30dPct).toFixed(0)}% em 30d enquanto as fees subiram: possível desconexão entre preço e uso`);
      }
      if (e.fundingRate8h > 0.0005) {
        score -= 0.5;
        w.push(`funding de ${(e.fundingRate8h * 100).toFixed(3)}%/8h: comprados lotados`);
      }
      if (e.mcapToTvl !== null && e.mcapToTvl < 0.5) s.push(`market cap é ${e.mcapToTvl.toFixed(2)}× o TVL`);
      return { ...e, score, strengths: s, weaknesses: w };
    })
    .sort((a, b) => b.score - a.score);
}

export interface Thesis {
  symbol: string;
  name: string;
  score: number;
  summary: string;
  thesis: string[];
  catalysts: { confirmed: string[]; speculative: string[] };
  bearCase: string[];
  invalidation: string[];
  pendingManual: string[];
  metrics: Record<string, string>;
}

export function buildThesis(s: Scored): Thesis {
  const bear = [...s.weaknesses];
  bear.push("receita de protocolos DeFi acompanha volume e preço do mercado: num mercado de baixa, as fees caem junto e o P/S \"barato\" deixa de ser barato");
  if (s.psAnnual !== null && s.psAnnual < 5) bear.push("P/S baixo pode refletir risco que o mercado vê e este screener não: hack, regulação, perda de market share ou receita inflada por incentivos");
  bear.push("liquidez em perps de altcoin some rápido em quedas fortes; stops podem executar bem pior que o preço do stop");
  const inval: string[] = [];
  if (s.fees30d) inval.push(`fees de 30d abaixo de ${usd(s.fees30d * 0.7)} (−30% do atual)`);
  if (s.holdersRevenue30d && s.holdersRevenue30d > 0) inval.push("receita para holders vai a zero (fim de buyback/burn/fee share)");
  if (s.tvl) inval.push(`TVL abaixo de ${usd(s.tvl * 0.7)} (−30% do atual)`);
  inval.push("unlock acima de 5% do supply circulante nos próximos 30 dias sem absorção (conferir manualmente)");
  return {
    symbol: s.symbol,
    name: s.name,
    score: Number(s.score.toFixed(2)),
    summary: s.strengths[0] ?? "sem ponto forte destacado",
    thesis: s.strengths,
    catalysts: {
      confirmed: [],
      speculative: s.feeGrowthPct !== null && s.feeGrowthPct > 10 ? ["continuação do crescimento de uso visto nas fees"] : [],
    },
    bearCase: bear,
    invalidation: inval,
    pendingManual: [
      "cronograma de unlocks dos próximos 90 dias (fonte: site do projeto ou Tokenomist)",
      "concentração dos top 10 / top 100 holders (explorer da chain)",
      "usuários ativos diários (dashboard do projeto, Dune ou Token Terminal)",
      "catalisadores confirmados com link e data (anúncios oficiais, governança)",
    ],
    metrics: {
      "market cap": s.mcap ? usd(s.mcap) : "?",
      FDV: s.fdv ? usd(s.fdv) : "?",
      "float (mcap/FDV)": s.floatPct !== null ? `${s.floatPct.toFixed(0)}%` : "?",
      "fees 30d": s.fees30d ? usd(s.fees30d) : "?",
      "receita 30d": s.revenue30d ? usd(s.revenue30d) : "?",
      "receita holders 30d": s.holdersRevenue30d ? usd(s.holdersRevenue30d) : "0",
      "P/S anual": s.psAnnual !== null ? `${s.psAnnual.toFixed(1)}×` : "?",
      "P/F anual": s.pfAnnual !== null ? `${s.pfAnnual.toFixed(1)}×` : "?",
      TVL: s.tvl ? usd(s.tvl) : "?",
      "retorno 30d": s.ret30dPct !== null ? `${s.ret30dPct.toFixed(1)}%` : "?",
      "funding 8h": `${(s.fundingRate8h * 100).toFixed(4)}%`,
      "volume perp 24h": usd(s.quoteVolume24h),
    },
  };
}
