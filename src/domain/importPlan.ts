import type { JournalDate } from './date';
import {
  lockViolation, normalizeQuestion, questionKey, validateQuestion, validateValue,
  type AnswerValue, type NewQuestion, type Question, type QuestionType,
} from './question';
import type { ImportPlan } from './store';

export interface IncomingQuestion {
  label: string; type: QuestionType; config: unknown; hideFromInsights: boolean; archivedAt: string | null; row: number;
}
export interface IncomingAnswer {
  date: JournalDate; label: string; type: QuestionType; value: AnswerValue; updated: string; row: number;
}
export interface PlanError { file: 'questions.csv' | 'answers.csv'; row: number; message: string }

/** What an answer to q is measured in, for a conflict message. */
function describeScale(q: NewQuestion): string {
  if (q.type === 'scale') return `${q.config.min} to ${q.config.max}`;
  if (q.type !== 'number') return q.type;
  const { min, max, decimals, unit } = q.config;
  return `min ${min ?? 'none'}, max ${max ?? 'none'}, decimals ${decimals}, unit ${unit ?? 'none'}`;
}

/**
 * True when answers recorded under `incoming` would mean something else under
 * `current`: the change is one the post-answer locks forbid, or the units
 * differ. Units stay editable, so a unit set on one side only is no conflict.
 */
function changesMeaning(incoming: NewQuestion, current: NewQuestion): boolean {
  if (lockViolation(incoming, current, true) !== null) return true;
  if (incoming.type !== 'number' || current.type !== 'number') return false;
  const a = incoming.config.unit?.toLowerCase();
  const b = current.config.unit?.toLowerCase();
  return !!a && !!b && a !== b;
}

/**
 * planImport matches incoming questions to existing ones (archived included)
 * by label+type, creates the rest, and resolves every answer to a question.
 * A matched question without answers (its id is not in `answered`) takes the
 * incoming settings; one with answers keeps its own, and incoming answers on a
 * different range, precision or unit are one conflict for the whole question.
 * Anything invalid is reported, not planned; callers abort when errors exist.
 */
export function planImport(
  existing: Question[], answered: ReadonlySet<number>, questions: IncomingQuestion[], answers: IncomingAnswer[],
): { plan: ImportPlan; errors: PlanError[] } {
  const errors: PlanError[] = [];
  const byKey = new Map<string, { id: number } | { key: string }>();
  const specs = new Map<string, NewQuestion>();
  const matches = new Map(existing.map((e) => [questionKey(e), e]));
  for (const [k, e] of matches) { byKey.set(k, { id: e.id }); specs.set(k, e); }

  const plan: ImportPlan = { newQuestions: [], updatedQuestions: [], answers: [], garmin: [] };
  const withAnswers = new Set(answers.map(questionKey));
  const seen = new Set<string>();
  const conflicts = new Set<string>();
  let n = 0;
  for (const q of questions) {
    const k = questionKey(q);
    if (seen.has(k)) continue;
    seen.add(k);
    const raw = { label: q.label, type: q.type, config: q.config, hideFromInsights: q.hideFromInsights } as NewQuestion;
    const err = validateQuestion(raw);
    if (err) { errors.push({ file: 'questions.csv', row: q.row, message: `question "${q.label}": ${err}` }); continue; }
    const nq = normalizeQuestion(raw);
    const match = matches.get(k);
    if (match && !answered.has(match.id)) {
      const question = { ...nq, label: match.label };
      specs.set(k, question);
      plan.updatedQuestions.push({ id: match.id, question });
      continue;
    }
    if (match) {
      if (withAnswers.has(k) && changesMeaning(nq, match)) {
        conflicts.add(k);
        errors.push({
          file: 'questions.csv', row: q.row,
          message: `"${match.label}" already has answers with different settings (backup: ${describeScale(nq)}; ` +
            `this device: ${describeScale(match)}). Rename the question on this device, then import again to keep both.`,
        });
      }
      continue;
    }
    const key = `new${n++}`;
    byKey.set(k, { key });
    specs.set(k, nq);
    plan.newQuestions.push({ key, question: nq, archivedAt: q.archivedAt });
  }

  for (const a of answers) {
    const k = questionKey(a);
    if (conflicts.has(k)) continue; // already reported, once for the question
    const ref = byKey.get(k);
    if (!ref) { errors.push({ file: 'answers.csv', row: a.row, message: `no question named "${a.label}" (${a.type})` }); continue; }
    const err = validateValue(specs.get(k)!, a.value);
    if (err) { errors.push({ file: 'answers.csv', row: a.row, message: err }); continue; }
    plan.answers.push({ date: a.date, ref, value: a.value, updated: a.updated });
  }
  return { plan, errors };
}
