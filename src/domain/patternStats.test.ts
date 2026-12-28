// src/domain/patternStats.test.ts
import { emptyMoments, fisherP, meanOf, push, stepUp, tTwoSidedP, welch } from './patternStats';

const of = (xs: number[]) => {
  const m = emptyMoments();
  for (const x of xs) push(m, x);
  return m;
};

describe('tTwoSidedP', () => {
  test.each([
    [2.0, 10, 0.0734],
    [3.0, 5, 0.0301],
    [1.0, 1, 0.5],
    [2.228139, 10, 0.05],
    [1.959964, 100000, 0.05],
  ])('t=%p df=%p -> p≈%p', (t, df, p) => {
    expect(tTwoSidedP(t, df)).toBeCloseTo(p, 3);
  });
  test('t=0 is certain, and the sign does not matter', () => {
    expect(tTwoSidedP(0, 7)).toBeCloseTo(1, 10);
    expect(tTwoSidedP(-2, 10)).toBeCloseTo(tTwoSidedP(2, 10), 12);
  });
  test('a huge t gives a tiny but valid probability', () => {
    const p = tTwoSidedP(50, 20);
    expect(p).toBeGreaterThanOrEqual(0);
    expect(p).toBeLessThan(1e-15);
  });
});

describe('welch', () => {
  test('identical groups: no difference', () => {
    const w = welch(of([1, 2, 3, 4, 5]), of([1, 2, 3, 4, 5]))!;
    expect(w.t).toBeCloseTo(0, 10);
    expect(w.d).toBeCloseTo(0, 10);
  });
  test('a clear difference has a large effect, a tiny p, and the sign of a - b', () => {
    const w = welch(of([10, 11, 12, 13, 14]), of([1, 2, 3, 4, 5]))!;
    expect(w.t).toBeCloseTo(9, 6);
    expect(w.df).toBeCloseTo(8, 6);
    expect(w.d).toBeCloseTo(9 / Math.sqrt(2.5), 6);
    expect(tTwoSidedP(w.t, w.df)).toBeLessThan(1e-4);
    expect(welch(of([1, 2, 3, 4, 5]), of([10, 11, 12, 13, 14]))!.d).toBeLessThan(0);
  });
  test('one constant group is still comparable', () => {
    const w = welch(of([3, 3, 3, 3]), of([1, 2, 3, 4, 5, 6]))!;
    expect(Number.isFinite(w.t) && Number.isFinite(w.d)).toBe(true);
  });
  test('two constant groups cannot be compared, decimals included: no float-noise "effect"', () => {
    expect(welch(of([3, 3, 3]), of([5, 5, 5]))).toBeNull();
    for (const v of [7.1, 72.4, 0.1, 10000.7]) expect(welch(of(Array(6).fill(v)), of(Array(24).fill(v)))).toBeNull();
  });
  test('fewer than two values in a group cannot be compared', () => {
    expect(welch(of([1]), of([1, 2, 3]))).toBeNull();
    expect(welch(of([]), of([1, 2, 3]))).toBeNull();
  });
});

test('meanOf', () => {
  expect(meanOf(of([1, 2, 3, 6]))).toBe(3);
});

describe('stepUp (Benjamini-Hochberg)', () => {
  test('the threshold is the largest p under its rank, even if an earlier one was not', () => {
    // m=4, q=0.05: ranks allow 0.0125, 0.025, 0.0375, 0.05
    expect(stepUp([0.04, 0.02, 0.024, 0.9], 4, 0.05)).toBe(0.024);
  });
  test('more tests make it stricter, and nothing passing is 0', () => {
    expect(stepUp([0.01], 1, 0.05)).toBe(0.01);
    expect(stepUp([0.01], 100, 0.05)).toBe(0);
    expect(stepUp([], 10, 0.05)).toBe(0);
  });
});

describe('fisherP', () => {
  test('matches R fisher.test', () => {
    expect(fisherP(3, 4, 1, 4)).toBeCloseTo(0.4857142857, 9); // the tea-tasting table
    expect(fisherP(1, 12, 9, 12)).toBeCloseTo(0.002759456, 9);
  });
  test('stays finite on long histories', () => {
    expect(fisherP(0, 3000, 3000, 3000)).toBeLessThan(1e-12);
    expect(fisherP(1500, 3000, 1500, 3000)).toBeCloseTo(1, 9);
  });
});
