import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alignPage, type Row } from './prepare/add-reader.ts';

const row = (line: string, readings: Record<string, string>): Row =>
  ({ page: 'p1', line, image: `images/${line}.jpg`, readings, suggested: Object.values(readings)[0] });

test('lines go to rows in order, one each; a line no row holds is left over', () => {
  const rows = [
    row('p1-000', { claude: 'سطر نخست این ستون است' }),
    row('p1-001', { claude: 'و این سطر دوم همان ستون' }),
    row('p1-002', { 'khana-k5': '٭' }),   // an ornament: no reader line for it
    row('p1-003', { claude: 'سطر سوم که آخرین است' }),
  ];
  const a = alignPage(rows, ['سطر نخست این ستون است', 'صور اسرافیل', 'و این سطر دوم همان ستون', 'سطر سوم که آخرین است']);
  assert.deepEqual(a.text, { 'p1-000': 'سطر نخست این ستون است', 'p1-001': 'و این سطر دوم همان ستون', 'p1-003': 'سطر سوم که آخرین است' });
  assert.deepEqual(a.leftover, [1]);
});

test('the same words further down the page do not pull a line out of order', () => {
  const rows = [
    row('p1-000', { claude: 'برای ازدیاد کار .' }),
    row('p1-001', { claude: 'سخنی دیگر در میان' }),
    row('p1-002', { claude: 'برای ازدیاد کار .' }),
  ];
  const a = alignPage(rows, ['برای ازدیاد کار .', 'سخنی دیگر در میان', 'برای ازدیاد کار ؟']);
  assert.equal(a.text['p1-002'], 'برای ازدیاد کار ؟');
});

test('a running head cut into boxes with a stray box between them is shared out in word order', () => {
  const rows = [
    row('p1-000', { 'khana-k5': '(شماره ۶)' }),
    row('p1-001', { 'khana-k5': 'میکل' }),   // a stray box from the masthead engraving
    row('p1-002', { 'khana-k5': '(ونفخ فی الصور فاذاهم من الاجداث)', claude: '( شماره ۶ ) ( ونفخ فی الصور فاذاهم من الاجداث )' }),
    row('p1-003', { 'khana-k5': '(صفحه ۱)' }),
  ];
  const a = alignPage(rows, ['( شمارهٔ ۶ ) ( وَنُفِخَ فِی الصُّورِ فَاِذاهُمْ مِنَ الاَجْداثِ ) ( صفحهٔ ۱ )']);
  assert.equal(a.text['p1-000'], '( شمارهٔ ۶ )');
  assert.equal(a.text['p1-002'], '( وَنُفِخَ فِی الصُّورِ فَاِذاهُمْ مِنَ الاَجْداثِ )');
  assert.equal(a.text['p1-003'], '( صفحهٔ ۱ )');
  assert.equal(a.text['p1-001'], undefined);
});

test('a box with both halves of a verse takes two lines, kept verbatim with their flags', () => {
  const rows = [row('p1-000', { 'khana-k5': 'یمن مقدمش زبر اورنگ در رشک خواست چرخ معلارا' })];
  const a = alignPage(rows, ['یمن مقدمش زبر اورنك؟', 'دررشك خواست چرخ‌معلارا']);
  assert.equal(a.text['p1-000'], 'یمن مقدمش زبر اورنك؟ دررشك خواست چرخ‌معلارا');
});
