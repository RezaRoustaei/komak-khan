import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planLine, alignWords } from './align.ts';
import { key } from '../shared/persian.ts';

const R = (g: string, c: string, k: string) => [
  { reader: 'gemini', text: g }, { reader: 'claude', text: c }, { reader: 'khana-k5', text: k },
];

test('comparison key ignores marks, tatweel, half-space and letter forms', () => {
  assert.equal(key('شمارهٔ'), key('شماره'));
  assert.equal(key('جهان‌گیر'), key('جهانگیر'));
  assert.equal(key('كتاب'), key('کتاب'));
  assert.equal(key('مـــرد'), key('مرد'));
  assert.equal(key('۱۷'), '17');
  assert.equal(key('کلمه؟'), key('کلمه'));
});

test('identical readings need no question', () => {
  const p = planLine('سال اول', R('سال اول', 'سال اول', 'سال اول'));
  assert.ok(p.pieces.every(x => x.agreed !== undefined));
  assert.equal(p.pieces.map(x => x.agreed).join(' '), 'سال اول');
});

test('one reader differing in letters gives a majority question on that word only', () => {
  const p = planLine('ممالک خارجه دو (۲) تومان', R('ممالک خارجه دو (۲) تومان', 'ممالک خارجه دو (۲) تومان', 'ممالک خارجه دو (۲) نومان'));
  const q = p.pieces.filter(x => !x.agreed);
  assert.equal(q.length, 1);
  assert.deepEqual([q[0].from, q[0].to, q[0].doubt], [4, 5, 'majority']);
  assert.deepEqual(q[0].choices, ['تومان', 'نومان']);
});

test('split and joined words line up as one piece', () => {
  const p = planLine('میرزا جهانگیر خان شیرازی و', R('میرزا جهان گیر خان شیرازی و', 'میرزا جهانگیر خان شیرازی و', 'میرزا جهان‌گیرخان شیرازی و'));
  const q = p.pieces.filter(x => !x.agreed);
  assert.equal(q.length, 1);
  assert.equal(q[0].doubt, 'marks');
  assert.deepEqual([q[0].from, q[0].to], [1, 3]);
  assert.ok(q[0].choices!.includes('جهان گیر خان'));
});

test('an unreadable mark is not offered as a choice, and two agreeing readers settle it', () => {
  const p = planLine('قیمت تک نمره', R('قیمت تک نمره', 'قیمت [؟] نمره', 'قیمت تک نمره'));
  assert.ok(p.pieces.every(x => x.agreed !== undefined));
});

test('one reader alone is not agreement', () => {
  const p = planLine('بسمه تعالی', R('', 'بسمه تعالی', ''));
  assert.ok(p.pieces.some(x => x.doubt === 'single'));
});

test('a line that differs almost everywhere becomes one whole-line question', () => {
  const p = planLine('ونفخ فی الصور فاذا هم', R('ونفخ فی الصور فاذا هم', 'ونفخ فی الصور فاذا هم', 'ونغ قی الصبر قاذا هو'));
  assert.ok(p.wholeLine);
  assert.equal(p.wholeLine!.choices.length, 2);
});

test('alignment covers every word of both sides exactly once', () => {
  const segs = alignWords('a b c d'.split(' '), 'a bc x d e'.split(' '));
  assert.equal(segs[0].p0, 0); assert.equal(segs.at(-1)!.p1, 4);
  assert.equal(segs[0].o0, 0); assert.equal(segs.at(-1)!.o1, 5);
  for (let i = 1; i < segs.length; i++) { assert.equal(segs[i].p0, segs[i - 1].p1); assert.equal(segs[i].o0, segs[i - 1].o1); }
});
