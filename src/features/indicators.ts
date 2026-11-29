import type { Candle } from "../types.ts";

/** All indicators are causal: output[i] uses only input[0..i]. NaN until warmed up. */

export function ema(xs: number[], n: number): number[] {
  const out = new Array<number>(xs.length).fill(NaN);
  if (xs.length < n) return out;
  const k = 2 / (n + 1);
  let s = 0;
  for (let i = 0; i < n; i++) s += xs[i]!;
  let prev = s / n;
  out[n - 1] = prev;
  for (let i = n; i < xs.length; i++) {
    prev = prev + k * (xs[i]! - prev);
    out[i] = prev;
  }
  return out;
}

export function rollingMean(xs: number[], n: number): number[] {
  const out = new Array<number>(xs.length).fill(NaN);
  let s = 0;
  for (let i = 0; i < xs.length; i++) {
    s += xs[i]!;
    if (i >= n) s -= xs[i - n]!;
    if (i >= n - 1) out[i] = s / n;
  }
  return out;
}

function rollingExtreme(xs: number[], n: number, pick: (a: number, b: number) => number): number[] {
  const out = new Array<number>(xs.length).fill(NaN);
  for (let i = n - 1; i < xs.length; i++) {
    let m = xs[i - n + 1]!;
    for (let j = i - n + 2; j <= i; j++) m = pick(m, xs[j]!);
    out[i] = m;
  }
  return out;
}

export const rollingMax = (xs: number[], n: number) => rollingExtreme(xs, n, Math.max);
export const rollingMin = (xs: number[], n: number) => rollingExtreme(xs, n, Math.min);

export function rollingStd(xs: number[], n: number): number[] {
  const mean = rollingMean(xs, n);
  const sq = rollingMean(xs.map((x) => x * x), n);
  return mean.map((m, i) => Math.sqrt(Math.max(0, sq[i]! - m * m)));
}

/** Wilder ATR. First value at index n (needs n true ranges, the first TR needs a previous close). */
export function atr(cs: Candle[], n: number): number[] {
  const out = new Array<number>(cs.length).fill(NaN);
  if (cs.length <= n) return out;
  const tr = (i: number) => {
    const c = cs[i]!;
    const pc = cs[i - 1]!.c;
    return Math.max(c.h - c.l, Math.abs(c.h - pc), Math.abs(c.l - pc));
  };
  let s = 0;
  for (let i = 1; i <= n; i++) s += tr(i);
  let prev = s / n;
  out[n] = prev;
  for (let i = n + 1; i < cs.length; i++) {
    prev = (prev * (n - 1) + tr(i)) / n;
    out[i] = prev;
  }
  return out;
}

/** Wilder RSI. */
export function rsi(xs: number[], n: number): number[] {
  const out = new Array<number>(xs.length).fill(NaN);
  if (xs.length <= n) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = xs[i]! - xs[i - 1]!;
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= n;
  loss /= n;
  const val = () => (loss === 0 ? 100 : gain === 0 ? 0 : 100 - 100 / (1 + gain / loss));
  out[n] = val();
  for (let i = n + 1; i < xs.length; i++) {
    const d = xs[i]! - xs[i - 1]!;
    gain = (gain * (n - 1) + Math.max(d, 0)) / n;
    loss = (loss * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = val();
  }
  return out;
}
