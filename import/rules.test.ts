import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rule, merge } from './rules.ts';

const R = (fable: string, ...others: string[]) =>
  Object.fromEntries([['fable', fable], ...others.map((t, i) => [`r${i}`, t])]);

test('spacing and punctuation only: Fable decides, nobody is asked', () => {
  assert.deepEqual(rule(['است', 'است .'], 'marks', R('است .', 'است', 'است'), false), { agreed: 'است .', by: 'typography' });
  assert.deepEqual(rule(['نایب السلطنه', 'نایب‌السلطنه.'], 'marks', R('نایب السلطنه .', 'نایب‌السلطنه.'), true),
    { agreed: 'نایب السلطنه .', by: 'typography' });
});

test('ک/گ only: Fable decides, and it is marked', () => {
  assert.deepEqual(rule(['کفت', 'گفت'], 'marks', R('گفت', 'کفت', 'کفت'), true), { agreed: 'گفت', by: 'gaf' });
});

test('hamza and madda are writing: never settled as typography', () => {
  const r = rule(['سوء', 'سؤ'], 'marks', R('سوء', 'سؤ'), false);
  assert.ok('choices' in r && r.choices.length === 2);
});

test('Fable and two others agree: settled in training parts, asked with Fable as one vote in held-out parts', () => {
  assert.deepEqual(rule(['تخویف', 'تحویف'], 'majority', R('تخویف', 'تخویف', 'تخویف', 'تحویف'), false), { agreed: 'تخویف', by: 'fable' });
  const held = rule(['تخویف', 'تحویف'], 'majority', R('تخویف', 'تخویف', 'تخویف', 'تحویف'), true);
  assert.deepEqual(held, { choices: ['تخویف', 'تحویف'], doubt: 'majority', machine: 'تخویف' });
});

test('Fable with only one other, or alone: asked as before', () => {
  assert.ok('choices' in rule(['حق', 'حتی'], 'letters', R('حق', 'حق', 'حتی', 'حتی'), false));
  const alone = rule(['بات', 'پات'], 'majority', R('بات', 'پات', 'پات', 'پات'), false);
  assert.ok('choices' in alone && alone.machine === undefined);
});

test('one reader is no check, and unreadable readings do not count', () => {
  assert.ok('choices' in rule(['است'], 'single', R('است', '', '[؟]'), false));
});

test('what only Khana read is left out', () => {
  assert.deepEqual(rule(['(شمار:ٔ ۳)'], 'single', { 'khana-k5': '(شمار:ٔ ۳)', fable: '', gemini: '' }, false), { agreed: '', by: 'single' });
});

test('buttons that differ only in dots or ک/گ become one, in Fable\'s form', () => {
  assert.deepEqual(merge(['میکند.', 'میکنند .', 'میکنند', 'می‌کنند'], 'میکنند .'), ['میکند.', 'میکنند .']);
  assert.deepEqual(merge(['کرد', 'گرد', 'کرده']), ['کرد', 'کرده']);
});
