/** Multinomial (softmax) logistic regression with L2, full-batch Adam. Deterministic. */

export interface LogisticModel {
  k: number;
  mean: number[];
  std: number[];
  /** k rows of (d weights + bias). */
  w: number[][];
}

export interface TrainOpts {
  l2?: number;
  iters?: number;
  lr?: number;
  /** Per-class sample weights (e.g. to rebalance). */
  classWeights?: number[];
}

function softmaxInPlace(z: Float64Array): void {
  let m = -Infinity;
  for (const v of z) m = Math.max(m, v);
  let s = 0;
  for (let i = 0; i < z.length; i++) {
    z[i] = Math.exp(z[i]! - m);
    s += z[i]!;
  }
  for (let i = 0; i < z.length; i++) z[i]! /= s;
}

export function trainLogistic(X: number[][], y: number[], k: number, opts: TrainOpts = {}): LogisticModel {
  const { l2 = 1e-3, iters = 300, lr = 0.05 } = opts;
  const n = X.length;
  const d = X[0]?.length ?? 0;
  const mean = new Array<number>(d).fill(0);
  const std = new Array<number>(d).fill(0);
  for (const x of X) for (let j = 0; j < d; j++) mean[j]! += x[j]! / n;
  for (const x of X) for (let j = 0; j < d; j++) std[j]! += (x[j]! - mean[j]!) ** 2 / n;
  for (let j = 0; j < d; j++) std[j] = Math.sqrt(std[j]!) || 1;

  const D = d + 1;
  const Xs = new Float64Array(n * D);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < d; j++) Xs[i * D + j] = (X[i]![j]! - mean[j]!) / std[j]!;
    Xs[i * D + d] = 1;
  }
  const cw = opts.classWeights ?? new Array<number>(k).fill(1);
  const sw = y.map((c) => cw[c]!);
  const swSum = sw.reduce((s, v) => s + v, 0) || 1;

  const W = new Float64Array(k * D);
  const g = new Float64Array(k * D);
  const m1 = new Float64Array(k * D);
  const m2 = new Float64Array(k * D);
  const z = new Float64Array(k);
  const b1 = 0.9;
  const b2 = 0.999;

  for (let it = 1; it <= iters; it++) {
    g.fill(0);
    for (let i = 0; i < n; i++) {
      const off = i * D;
      for (let c = 0; c < k; c++) {
        let s = 0;
        for (let j = 0; j < D; j++) s += W[c * D + j]! * Xs[off + j]!;
        z[c] = s;
      }
      softmaxInPlace(z);
      const wi = sw[i]! / swSum;
      for (let c = 0; c < k; c++) {
        const err = (z[c]! - (y[i] === c ? 1 : 0)) * wi;
        for (let j = 0; j < D; j++) g[c * D + j]! += err * Xs[off + j]!;
      }
    }
    for (let p = 0; p < k * D; p++) {
      const reg = p % D === d ? 0 : l2 * W[p]!;
      const gp = g[p]! + reg;
      m1[p] = b1 * m1[p]! + (1 - b1) * gp;
      m2[p] = b2 * m2[p]! + (1 - b2) * gp * gp;
      const mh = m1[p]! / (1 - b1 ** it);
      const vh = m2[p]! / (1 - b2 ** it);
      W[p]! -= (lr * mh) / (Math.sqrt(vh) + 1e-8);
    }
  }
  const w = Array.from({ length: k }, (_, c) => Array.from(W.subarray(c * D, (c + 1) * D)));
  return { k, mean, std, w };
}

export function predictProba(m: LogisticModel, x: number[]): number[] {
  const d = m.mean.length;
  const z = new Float64Array(m.k);
  for (let c = 0; c < m.k; c++) {
    const wc = m.w[c]!;
    let s = wc[d]!;
    for (let j = 0; j < d; j++) s += wc[j]! * ((x[j]! - m.mean[j]!) / m.std[j]!);
    z[c] = s;
  }
  softmaxInPlace(z);
  return Array.from(z);
}
