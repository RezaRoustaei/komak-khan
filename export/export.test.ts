import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitForKhana, type ExportLine } from './export.ts';

const line = (ref: string, split: 'train' | 'test'): ExportLine => ({
  page: 'p1', part: '1', part_page: 1, page_label: null, split, ref, status: 'done', level: 'two',
  suggested: 'متن', final_text: 'متن', machines_agreed: 0, readings: null,
});

test('lines kept out of Khana go in neither training nor test', () => {
  const lines = [line('p1-000', 'train'), line('p1-001', 'train'), line('p1-002', 'test'), line('p1-003', 'test')];
  const { train, test: held } = splitForKhana(lines, new Set(['p1-001', 'p1-003']));
  assert.deepEqual(train.map(l => l.ref), ['p1-000']);
  assert.deepEqual(held.map(l => l.ref), ['p1-002']);
});

test('a question is a ک/گ choice only when two choices differ in ک/گ, spacing aside', async () => {
  const { asksGaf } = await import('./export.ts');
  assert.equal(asksGaf(['گفت', 'کفت', 'گفتن']), true);
  assert.equal(asksGaf(['بزرگ تر', 'بزرکتر']), true);
  assert.equal(asksGaf(['گفت', 'گفتن']), false);
  assert.equal(asksGaf(['می گفت', 'می‌گفت']), false);
});
