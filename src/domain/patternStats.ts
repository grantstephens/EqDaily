// src/domain/patternStats.ts
/**
 * Small statistics kit for Patterns: Welch's t-test and Cohen's d for numbers, Fisher's test and Cohen's h for
 * rates, and the Benjamini-Hochberg step-up for many tests at once.
 */

export const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

// ln Γ(x), Lanczos approximation (Numerical Recipes), ~1e-10 accurate.
function lgamma(x: number): number {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091,
    -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (const cj of c) ser += cj / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

// Continued fraction for the incomplete beta function (Lentz's method).
function betacf(a: number, b: number, x: number): number {
  const FPMIN = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 3e-14) break;
  }
  return h;
}

// Regularised incomplete beta I_x(a, b).
function betai(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/** Two-sided p-value of Student's t with `df` degrees of freedom. */
export function tTwoSidedP(t: number, df: number): number {
  return betai(df / (df + t * t), df / 2, 0.5);
}

/** One group's size and running sums: all a mean and a variance need, gathered in a single pass. */
export interface Moments { n: number; sum: number; squares: number }

export const emptyMoments = (): Moments => ({ n: 0, sum: 0, squares: 0 });

export function push(m: Moments, x: number): void {
  m.n++;
  m.sum += x;
  m.squares += x * x;
}

export const meanOf = (m: Moments): number => m.sum / m.n;

/** Sample variance. Identical decimals (7.1, 7.1, ...) leave float noise behind; that counts as exactly constant. */
export function varianceOf(m: Moments): number {
  const v = (m.squares - (m.sum * m.sum) / m.n) / (m.n - 1);
  return v <= 1e-12 * (m.squares / m.n) ? 0 : v;
}

export interface Contrast { t: number; df: number; d: number }

/**
 * contrast tests a weighted sum of group means against zero, each group with its own variance (Welch). `d` is in
 * pooled SDs. A handful of answers can agree by luck when a slider has a favourite value, so no group counts as less
 * variable than all of them pooled. Null when a group has fewer than two values or when no group varies at all
 * (nothing to compare against). The p-value is left to tTwoSidedP, so callers only pay for it once the effect is
 * worth it.
 */
export function contrast(groups: readonly Moments[], weights: readonly number[]): Contrast | null {
  let squares = 0;
  let spare = 0;
  for (const g of groups) {
    if (g.n < 2) return null;
    squares += (g.n - 1) * varianceOf(g);
    spare += g.n - 1;
  }
  if (squares === 0) return null;
  const pooled = squares / spare;
  let diff = 0;
  let se2 = 0;
  let spread = 0;
  groups.forEach((g, k) => {
    const w = weights[k]!;
    const part = (w * w * Math.max(varianceOf(g), pooled)) / g.n;
    diff += w * meanOf(g);
    se2 += part;
    spread += (part * part) / (g.n - 1);
  });
  return { t: diff / Math.sqrt(se2), df: (se2 * se2) / spread, d: diff / Math.sqrt(pooled) };
}

/** welch compares the means of two groups (a minus b). */
export const welch = (a: Moments, b: Moments): Contrast | null => contrast([a, b], [1, -1]);

/**
 * stepUp is the Benjamini-Hochberg threshold: of `tests` comparisons run, p-values at or below the returned value
 * are discoveries at false-discovery rate `q`. `ps` may hold only the promising ones; leaving the rest out only
 * makes it stricter. 0 when nothing passes.
 */
export function stepUp(ps: readonly number[], tests: number, q: number): number {
  const sorted = [...ps].sort((a, b) => a - b);
  for (let k = sorted.length; k > 0; k--) if (sorted[k - 1]! <= (k * q) / tests) return sorted[k - 1]!;
  return 0;
}

/**
 * stickiness is the lag-1 autocorrelation of a series indexed by day, over neighbouring days that both have a value
 * (NaN = none). 0 when it cannot be told.
 */
export function stickiness(n: number, at: (i: number) => number): number {
  const all = emptyMoments();
  for (let i = 0; i < n; i++) {
    const v = at(i);
    if (!Number.isNaN(v)) push(all, v);
  }
  if (all.n < 3) return 0;
  const mean = meanOf(all);
  const variance = varianceOf(all);
  if (variance === 0) return 0;
  let product = 0;
  let pairs = 0;
  let previous = NaN;
  for (let i = 0; i < n; i++) {
    const v = at(i);
    if (!Number.isNaN(v) && !Number.isNaN(previous)) {
      product += (v - mean) * (previous - mean);
      pairs++;
    }
    previous = v;
  }
  return pairs === 0 ? 0 : product / pairs / variance;
}

/**
 * When two series both tend to repeat yesterday (an every-other-day habit does not count), their days are not separate pieces of evidence: this is how many
 * days it takes to be worth one (Bartlett). Never below 1; capped, since a short series cannot tell 0.95 from 1.
 */
export function inflation(a: number, b: number): number {
  const r = Math.min(0.95, Math.max(0, a) * Math.max(0, b));
  return (1 + r) / (1 - r);
}

/** Cohen's h: the effect size for the gap between two proportions (p minus q). */
export const cohensH = (p: number, q: number): number => 2 * (Math.asin(Math.sqrt(p)) - Math.asin(Math.sqrt(q)));

/**
 * fisherP is the two-sided p-value of Fisher's exact test: of `n1` days in one
 * group `k1` were yes, of `n2` in the other `k2`. It sums every split of the
 * yes days between the groups that is no more likely than the one observed.
 */
export function fisherP(k1: number, n1: number, k2: number, n2: number): number {
  const yes = k1 + k2;
  const lo = Math.max(0, yes - n2);
  const hi = Math.min(yes, n1);
  // Weights relative to the most likely split, each from its neighbour, so no factorial can overflow.
  const mode = Math.min(hi, Math.max(lo, Math.floor(((n1 + 1) * (yes + 1)) / (n1 + n2 + 2))));
  const step = (k: number) => ((n1 - k) * (yes - k)) / ((k + 1) * (n2 - yes + k + 1)); // P(k+1) / P(k)
  const weights = [1];
  for (let k = mode, w = 1; k < hi; k++) weights.push((w *= step(k)));
  for (let k = mode, w = 1; k > lo; k--) weights.push((w /= step(k - 1)));
  let observed = 1;
  for (let k = mode; k < k1; k++) observed *= step(k);
  for (let k = mode; k > k1; k--) observed /= step(k - 1);
  let total = 0;
  let extreme = 0;
  for (const w of weights) {
    total += w;
    if (w <= observed * (1 + 1e-7)) extreme += w;
  }
  return extreme / total;
}
