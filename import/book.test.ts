import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const TMP = mkdtempSync(join(tmpdir(), 'komak-book-'));
process.env.KOMAK_DATA = TMP;
const { loadBook, splitOf } = await import('./book.ts');

const good = {
  id: 'b', title_fa: 'کتاب', rights_note: 'در مالکیت عمومی', takedown_contact: 'https://example.org/issues',
  answers_needed: 2, answers_max: 3, ask_spacing: false, held_out_parts: ['2'],
};
const line = (part: string, ref: string) => JSON.stringify({ page: `p${part}`, part, line: ref, readings: { a: 'x' }, suggested: 'x' });
function book(profile: object, lines = [line('1', 'l1'), line('2', 'l2')]) {
  const dir = join(TMP, 'books', 'b');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'book.json'), JSON.stringify(profile));
  writeFileSync(join(dir, 'lines.jsonl'), lines.join('\n') + '\n');
  return loadBook('b');
}

test('a complete book loads without problems, and its held-out part is test', () => {
  const b = book(good);
  assert.deepEqual(b.problems, []);
  assert.deepEqual(b.lines.map(l => splitOf(b.book, l)), ['train', 'test']);
});

test('no rights note or takedown contact, or a placeholder, is refused', () => {
  assert.ok(book({ ...good, takedown_contact: '' }).problems.some(p => p.includes('takedown_contact')));
  assert.ok(book({ ...good, takedown_contact: '[FILL IN: a link]' }).problems.some(p => p.includes('takedown_contact')));
  assert.ok(book({ ...good, rights_note: undefined }).problems.some(p => p.includes('rights_note')));
});

test('a held-out part with no lines is refused (it would hold nothing out)', () => {
  assert.ok(book({ ...good, held_out_parts: ['02'] }).problems.some(p => p.includes('"02"')));
});

test('a line ref used twice is refused', () => {
  assert.ok(book(good, [line('1', 'l1'), line('2', 'l1')]).problems.some(p => p.includes('twice')));
});

test('levels: unsure marks are no difference; ک/گ and dashes count as marks', async () => {
  const { levelOf } = await import('./build.ts');
  const img = 'images/x.jpg';
  assert.equal(levelOf({ image: img, readings: { a: 'کلمه؟ دیگر', b: 'کلمه دیگر' } }), 'all');
  assert.equal(levelOf({ image: img, readings: { a: 'گفت — بلی', b: 'کفت - بلی', c: '( کفت ) بلی' } }), 'marks');
  assert.equal(levelOf({ image: img, readings: { a: 'وقتی', b: 'وقتی؟', c: 'وقعی' } }), 'two');
  assert.equal(levelOf({ image: img, readings: { a: 'وقتی', b: 'وقعی' } }), 'differ');
});
