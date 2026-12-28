import type { JournalDate } from './date';
import type { GarminSeries } from './garminSeries';
import { MIN_PAIRED, RATES } from './patternCompare';
import { DETECTORS, type Candidate, type FindingKind, type Story } from './patternDetectors';
import { stepUp } from './patternStats';
import { buildTracks } from './patternTracks';
import type { Answer, Question } from './question';

export type { FindingKind } from './patternDetectors';
export type { Bar } from './patternText';

export const MAX_FINDINGS = 8;

export interface Finding extends Story {
  kind: FindingKind;
  confidence: 'solid' | 'hint';
  caveat?: string;
  outcome: { id: number; label: string; option?: string };
  drivers: { id: number; label: string; option?: string }[];
  lag: number;
}

export type PatternsResult =
  /** Too few days of answers to compare anything yet. */
  | { status: 'insufficient' }
  /** Things were compared and nothing stood out. */
  | { status: 'none' }
  | { status: 'found'; findings: Finding[] };

/** How interesting each kind is, all else equal: the less obvious, the higher. */
const WEIGHT: Record<FindingKind, number> = {
  combo: 1.25, sweetspot: 1.2, run: 1.15, profile: 1.15, words: 1.1, link: 1, shift: 1, weekday: 0.85,
};

interface Scored { candidate: Candidate; confidence: Finding['confidence']; score: number }

/** The questions a candidate connects, as "driver>outcome": no two findings tell the same pair's story. */
const pairsOf = (c: Candidate): string[] =>
  c.drivers.length === 0 ? [`${c.kind}>${c.outcome.id}:${c.outcome.option ?? ''}`]
    : c.drivers.map((d) => `${d.id}${c.kind === 'words' ? `:${d.option}` : ''}>${c.outcome.id}`);

function repeats(c: Candidate, told: Set<string>): boolean {
  if (c.kind === 'profile') return false; // a summary of several pairs, not one of them again
  const pairs = pairsOf(c);
  // On the same day, A-with-B and B-with-A are one story.
  const reverse = c.lag === 0 && c.drivers.length === 1 && told.has(`${c.outcome.id}>${c.drivers[0]!.id}`);
  return reverse || pairs.every((p) => told.has(p));
}

/** Strongest first, but each repeat of a kind or an outcome costs, so the list reads as different discoveries. */
function choose(pool: Scored[]): Scored[] {
  const chosen: Scored[] = [];
  const told = new Set<string>();
  const kinds = new Map<FindingKind, number>();
  const outcomes = new Map<string, number>();
  const outcomeKey = (s: Scored) => `${s.candidate.outcome.id}:${s.candidate.outcome.option ?? ''}`;
  const left = [...pool];
  while (chosen.length < MAX_FINDINGS) {
    let best = -1;
    let bestScore = 0;
    left.forEach((s, i) => {
      if (repeats(s.candidate, told)) return;
      const value = s.score * 0.55 ** (kinds.get(s.candidate.kind) ?? 0) * 0.7 ** (outcomes.get(outcomeKey(s)) ?? 0);
      if (value > bestScore) { best = i; bestScore = value; }
    });
    if (best < 0) break;
    const [s] = left.splice(best, 1) as [Scored];
    chosen.push(s);
    if (s.candidate.kind !== 'profile') for (const p of pairsOf(s.candidate)) told.add(p);
    kinds.set(s.candidate.kind, (kinds.get(s.candidate.kind) ?? 0) + 1);
    outcomes.set(outcomeKey(s), (outcomes.get(outcomeKey(s)) ?? 0) + 1);
  }
  return chosen;
}

/**
 * patternSteps looks through everything answered over `dates` (consecutive days, ending today) with every detector,
 * keeps what survives the correction for how much was tried, and returns a varied handful. Association, never cause.
 * A long history takes a while: it yields between short pieces of work so a screen can stay responsive or give up.
 */
export function* patternSteps(
  questions: Question[], answers: Answer[], dates: readonly JournalDate[], garmin: readonly GarminSeries[] = [],
): Generator<void, PatternsResult> {
  const tracks = buildTracks(questions, answers, dates, garmin);
  if (tracks.answeredDays < MIN_PAIRED) return { status: 'insufficient' };

  const pool: Scored[] = [];
  for (const detect of DETECTORS) {
    const { candidates, tests } = yield* detect(tracks);
    const ps = candidates.map((c) => c.p);
    const rate = candidates[0]?.kind === 'link' ? RATES.link : RATES.other;
    const hint = stepUp(ps, tests, rate.hint);
    const solid = stepUp(ps, tests, rate.solid);
    for (const candidate of candidates) {
      if (candidate.p > hint) continue;
      const confidence = candidate.p <= solid && candidate.caveat === undefined ? 'solid' : 'hint';
      const score = Math.min(candidate.effect, 2) * WEIGHT[candidate.kind] * (confidence === 'solid' ? 1 : 0.6);
      pool.push({ candidate, confidence, score });
    }
  }
  if (pool.length === 0) return { status: 'none' };

  // Stories are only written for what is shown; "this applies today" then lifts a finding up the list.
  const stories = new Map<Candidate, Story>();
  const storyOf = (c: Candidate) => stories.get(c) ?? stories.set(c, c.story()).get(c)!;
  const findings = choose(pool).map((s) => {
    const { kind, outcome, drivers, lag, caveat } = s.candidate;
    const subject = ({ id, label, option }: { id: number; label: string; option?: string }) => ({ id, label, option });
    return {
      finding: { kind, confidence: s.confidence, caveat, lag, outcome: subject(outcome), drivers: drivers.map(subject), ...storyOf(s.candidate) },
      score: s.score,
    };
  });
  findings.sort((a, b) => (b.finding.today ? 1.3 : 1) * b.score - (a.finding.today ? 1.3 : 1) * a.score);
  return { status: 'found', findings: findings.map((f) => f.finding) };
}

/** findPatterns runs patternSteps in one go. */
export function findPatterns(...args: Parameters<typeof patternSteps>): PatternsResult {
  const steps = patternSteps(...args);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}
