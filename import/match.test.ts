import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchLines, splitAcross } from './prepare/match.ts';

const box = (x: number, y: number): [number, number, number, number] => [x, y, x + 100, y + 40];

test('lines match by content, whatever their order', () => {
  // Boxes row by row across two columns; the reader column by column.
  const m = matchLines(['ستون راست یک', 'ستون چپ یک', 'ستون راست دو', 'ستون چپ دو'],
    [box(500, 0), box(0, 0), box(500, 50), box(0, 50)],
    ['ستون راست یک', 'ستون راست دو', 'ستون چپ یک', 'ستون چپ دو']);
  assert.deepEqual(m.order, [0, 2, 1, 3]);
  assert.deepEqual(m.unmatched, []);
});

test('a running head cut into three boxes takes its words from one reader line', () => {
  const m = matchLines(['(شمارهٔ ۶)', 'صوراسرافیل', '(صفحهٔ ۲)'], [box(800, 0), box(400, 0), box(0, 0)],
    ['( شماره ۶ ) صور اسرافیل ( صفحه ۲ )']);
  assert.deepEqual(m.text, ['( شماره ۶ )', 'صور اسرافیل', '( صفحه ۲ )']);
});

test('one box holding both halves of a verse takes two reader lines', () => {
  const m = matchLines(['یمن مقدمش زبر اورنگ در رشک خواست چرخ معلارا گفت از صمیم قلب مهم حامی'], [box(0, 0)],
    ['یمن مقدمش زبر اورنگ در رشک خواست چرخ معلارا', 'گفت از صمیم قلب مهم حامی']);
  assert.equal(m.text[0], 'یمن مقدمش زبر اورنگ در رشک خواست چرخ معلارا گفت از صمیم قلب مهم حامی');
});

test('a piece of a line is not matched to the whole line', () => {
  const m = matchLines(['صور اسرافیل'], [box(0, 0)], ['( شماره ۶ ) صور اسرافیل ( صفحه ۴ ) و چند کلمهٔ دیگر']);
  assert.equal(m.text[0], null);
});

test('lone brackets stay with their box', () => {
  assert.deepEqual(splitAcross(['(شمار:ٔ۶)', 'صور سر افبل'], '( شماره ۶ ) صور اسرافیل'), ['( شماره ۶ )', 'صور اسرافیل']);
});
