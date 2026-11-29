import type { Candle, FundingPoint } from "../src/types.ts";
import { CANDLE_MS } from "../src/types.ts";

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Random-walk candles with optional drift per candle (fraction). */
export function synthCandles(n: number, seed: number, drift = 0, vol = 0.003, start = 100, t0 = 1_700_000_000_000): Candle[] {
  const r = rng(seed);
  const out: Candle[] = [];
  let p = start;
  for (let i = 0; i < n; i++) {
    const o = p;
    const ret = drift + (r() - 0.5) * 2 * vol;
    const c = o * (1 + ret);
    const h = Math.max(o, c) * (1 + r() * vol * 0.5);
    const l = Math.min(o, c) * (1 - r() * vol * 0.5);
    out.push({ t: t0 + i * CANDLE_MS, o, h, l, c, v: 1000 + r() * 500 });
    p = c;
  }
  return out;
}

export function synthFunding(cs: Candle[], rate = 0.0001): FundingPoint[] {
  const out: FundingPoint[] = [];
  const eight = 8 * 3600_000;
  const start = Math.ceil(cs[0]!.t / eight) * eight;
  for (let t = start; t <= cs.at(-1)!.t + CANDLE_MS; t += eight) {
    out.push({ t, rate: rate * (1 + Math.sin(t / eight / 5)) });
  }
  return out;
}
