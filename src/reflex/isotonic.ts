/** Isotonic regression via pool-adjacent-violators. Maps a raw score to a calibrated probability. */

export interface Isotonic {
  /** Block upper bounds on the score axis, ascending. */
  xs: number[];
  /** Calibrated value of each block, non-decreasing. */
  ys: number[];
}

/**
 * `minBlock`: blocks with fewer samples are merged into a neighbour. Without it the
 * extreme tails are fitted on a handful of points and come out wildly overconfident.
 * Merging adjacent blocks keeps the fit monotonic (a weighted mean lies between them).
 */
export function fitIsotonic(scores: number[], labels: number[], minBlock = 1): Isotonic {
  const m = pav(scores, labels);
  const xs = [...m.xs];
  const ys = [...m.ys];
  const ws = [...m.ws];
  let k = 0;
  while (xs.length > 1 && k < xs.length) {
    if (ws[k]! >= minBlock) {
      k++;
      continue;
    }
    const j = k === xs.length - 1 ? k - 1 : k + 1; // merge with next, or previous for the last block
    const lo = Math.min(j, k);
    const w = ws[lo]! + ws[lo + 1]!;
    ys[lo] = (ys[lo]! * ws[lo]! + ys[lo + 1]! * ws[lo + 1]!) / w;
    ws[lo] = w;
    xs[lo] = xs[lo + 1]!;
    xs.splice(lo + 1, 1);
    ys.splice(lo + 1, 1);
    ws.splice(lo + 1, 1);
    k = lo;
  }
  return { xs, ys };
}

function pav(scores: number[], labels: number[]): Isotonic & { ws: number[] } {
  const idx = scores.map((_, i) => i).sort((a, b) => scores[a]! - scores[b]!);
  const val: number[] = [];
  const wt: number[] = [];
  const hi: number[] = [];
  for (const i of idx) {
    val.push(labels[i]!);
    wt.push(1);
    hi.push(scores[i]!);
    while (val.length > 1 && val[val.length - 2]! > val[val.length - 1]!) {
      const w = wt.pop()! + wt[wt.length - 1]!;
      const v = (val.pop()! * (w - wt[wt.length - 1]!) + val[val.length - 1]! * wt[wt.length - 1]!) / w;
      const h = hi.pop()!;
      val[val.length - 1] = v;
      wt[wt.length - 1] = w;
      hi[hi.length - 1] = h;
    }
  }
  return { xs: hi, ys: val, ws: wt };
}

export function predictIsotonic(m: Isotonic, s: number): number {
  if (m.xs.length === 0) return 0;
  let lo = 0;
  let hi = m.xs.length - 1;
  if (s >= m.xs[hi]!) return m.ys[hi]!;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (m.xs[mid]! >= s) hi = mid;
    else lo = mid + 1;
  }
  return m.ys[lo]!;
}
