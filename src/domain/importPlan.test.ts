import { planImport } from './importPlan';
import type { Question } from './question';

const ex: Question = { id: 7, label: 'Exercise', type: 'yesno', config: {} as never, hideFromInsights: false, sort: 0, archivedAt: '2026-01-01T00:00:00Z', created: 'T' };
const NONE = new Set<number>();
const inc = (label: string, type: any = 'yesno', config: any = {}, row = 2) => ({ label, type, config, hideFromInsights: false, archivedAt: null, row });
const ans = (label: string, value: any, row = 2, type: any = 'yesno') => ({ date: '2026-10-01', label, type, value, updated: '2026-10-01T00:00:00Z', row });

test('answers attach to an existing (even archived) question by id; it is not re-created', () => {
  const { plan, errors } = planImport([ex], new Set([7]), [inc('exercise')], [ans('Exercise', true)]);
  expect(errors).toEqual([]);
  expect(plan.newQuestions).toEqual([]);
  expect(plan.updatedQuestions).toEqual([]);
  expect(plan.answers[0]!.ref).toEqual({ id: 7 });
});
test('unknown question is created and answers reference its key', () => {
  const { plan } = planImport([], NONE, [inc('Meals', 'number', { decimals: 0 })], [ans('Meals', 3, 2, 'number')]);
  expect(plan.newQuestions).toHaveLength(1);
  expect('key' in plan.answers[0]!.ref).toBe(true);
});
test('answer with no matching question is an error with its row', () => {
  const { errors } = planImport([], NONE, [], [ans('Ghost', true, 5)]);
  expect(errors).toEqual([{ file: 'answers.csv', row: 5, message: expect.stringMatching(/Ghost/) }]);
});
test('invalid value for the matched question is an error', () => {
  const { errors } = planImport([ex], NONE, [], [ans('Exercise', 'maybe', 9)]);
  expect(errors[0]).toMatchObject({ row: 9 });
});
test('invalid incoming question is an error', () => {
  const { errors } = planImport([], NONE, [inc('', 'yesno', {}, 4)], []);
  expect(errors).toEqual([{ file: 'questions.csv', row: 4, message: expect.any(String) }]);
});
test('duplicate incoming questions collapse', () => {
  const { plan } = planImport([], NONE, [inc('A'), inc('a')], []);
  expect(plan.newQuestions).toHaveLength(1);
});

describe('a matched question with different settings', () => {
  const own = (type: any, config: any): Question =>
    ({ id: 3, label: 'Mood', type, config, hideFromInsights: false, sort: 0, archivedAt: null, created: 'T' }) as Question;
  const ANSWERED = new Set([3]);

  test('without answers it takes the backup settings, and answers are checked against those', () => {
    const { plan, errors } = planImport(
      [own('scale', { min: 1, max: 10 })], NONE, [inc('mood', 'scale', { min: 0, max: 5, step: 1 })], [ans('Mood', 0, 2, 'scale')]);
    expect(errors).toEqual([]);
    expect(plan.updatedQuestions).toEqual([
      { id: 3, question: { label: 'Mood', type: 'scale', config: { min: 0, max: 5, step: 1 }, hideFromInsights: false } }]);
    expect(plan.answers).toHaveLength(1);
  });
  test('with answers a different range is one conflict, however many answers it covers', () => {
    const { errors } = planImport(
      [own('scale', { min: 1, max: 10 })], ANSWERED, [inc('Mood', 'scale', { min: 0, max: 10 }, 6)],
      [ans('Mood', 0, 2, 'scale'), ans('Mood', 0, 3, 'scale'), ans('Mood', 5, 4, 'scale')]);
    expect(errors).toEqual([{ file: 'questions.csv', row: 6, message: expect.stringMatching(/Mood.*0 to 10.*1 to 10/) }]);
  });
  test('a different range without incoming answers is no conflict', () => {
    const { plan, errors } = planImport([own('scale', { min: 1, max: 10 })], ANSWERED, [inc('Mood', 'scale', { min: 0, max: 10 })], []);
    expect(errors).toEqual([]);
    expect(plan.updatedQuestions).toEqual([]);
  });
  test.each([
    ['a different unit', { decimals: 1, unit: 'kg' }, { decimals: 1, unit: 'lb' }, 1],
    ['the same unit in another case', { decimals: 1, unit: 'Kg' }, { decimals: 1, unit: ' kg ' }, 0],
    ['a unit added since the backup', { decimals: 1, unit: 'kg' }, { decimals: 1 }, 0],
    ['more decimals in the backup', { decimals: 0 }, { decimals: 1 }, 1],
    ['decimals raised since the backup', { decimals: 1 }, { decimals: 0 }, 0],
    ['a different max', { decimals: 0, max: 10 }, { decimals: 0, max: 20 }, 1],
  ])('an answered number question: %s', (_name, mine, theirs, conflicts) => {
    const { errors } = planImport([own('number', mine)], ANSWERED, [inc('Mood', 'number', theirs)], [ans('Mood', 3, 2, 'number')]);
    expect(errors).toHaveLength(conflicts);
  });
});
