import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, weight, assemble } from '../src/agreement.ts';
import { NOT_TEXT } from '../../shared/persian.ts';

const v = (answer: string, w = 1) => ({ answer, weight: w });

test('weights: newcomers count fully, misses lower the weight', () => {
  assert.equal(weight(0, 0), 1);
  assert.equal(weight(10, 10), 1);
  assert.ok(Math.abs(weight(10, 5) - 7 / 12) < 1e-9);
});

test('two matching answers settle a two-person question', () => {
  assert.deepEqual(decide([v('a'), v('a')], 2, 3), { status: 'done', result: 'a' });
  assert.deepEqual(decide([v('a'), v('b')], 2, 3), { status: 'open' });
  assert.deepEqual(decide([v('a'), v('b'), v('a')], 2, 3), { status: 'done', result: 'a' });
  assert.deepEqual(decide([v('a'), v('b'), v('c')], 2, 3), { status: 'disputed' });
});

test('one answer settles a one-person question, unless the person is unreliable', () => {
  assert.deepEqual(decide([v('a')], 1, 2), { status: 'done', result: 'a' });
  assert.deepEqual(decide([v('a', 0.4)], 1, 2), { status: 'open' });
  // Two people agreeing close it at the limit even with low weights.
  assert.deepEqual(decide([v('a', 0.4), v('a', 0.4)], 1, 2), { status: 'done', result: 'a' });
});

test('skips do not count', () => {
  assert.deepEqual(decide([v(''), v(''), v('')], 2, 3), { status: 'open' });
  assert.deepEqual(decide([v(''), v('a'), v('a')], 2, 3), { status: 'done', result: 'a' });
});

test('a line is assembled only when every question is settled', () => {
  const parts = [{ t: 'سایر' }, { task: 'x' }, { t: 'ایران' }];
  assert.equal(assemble(parts, new Map([['x', null]])), null);
  assert.equal(assemble(parts, new Map([['x', 'بلاد']])), 'سایر بلاد ایران');
});

test('a piece settled as "not text" is left out of the line', () => {
  const parts = [{ t: 'سال' }, { task: 'a' }, { t: 'اول' }];
  assert.equal(assemble(parts, new Map([['a', NOT_TEXT]])), 'سال اول');
  assert.equal(assemble([{ task: 'a' }], new Map([['a', NOT_TEXT]])), '');
});

test("Fable's reading as one vote: one matching person settles it, one who differs does not", () => {
  assert.deepEqual(decide([v('تخویف')], 2, 3, 'تخویف'), { status: 'done', result: 'تخویف' });
  assert.deepEqual(decide([v('تحویف')], 2, 3, 'تخویف'), { status: 'open' });
  assert.deepEqual(decide([v('تحویف'), v('تحویف')], 2, 3, 'تخویف'), { status: 'done', result: 'تحویف' });
  assert.deepEqual(decide([v('')], 2, 3, 'تخویف'), { status: 'open' });
  // a person who missed some known answers still settles it with Fable; a spacing variant counts as the same
  assert.deepEqual(decide([v('تخویف', 0.83)], 2, 3, 'تخویف'), { status: 'done', result: 'تخویف' });
  assert.deepEqual(decide([v('تخویف .', 0.7)], 2, 3, 'تخویف'), { status: 'done', result: 'تخویف' });
  assert.deepEqual(decide([v('تخویف', 0.4)], 2, 3, 'تخویف'), { status: 'open' });
  // three people who all differ from Fable and each other: disputed, as without it
  assert.deepEqual(decide([v('a'), v('b'), v('c')], 2, 3, 'x'), { status: 'disputed' });
});
