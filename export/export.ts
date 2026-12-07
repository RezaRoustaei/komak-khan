// Exports a project's lines from the bot's database.
//
//   node export/export.ts sur-esrafil [--remote]      (--remote reads the live database; default is the local one)
//
// Writes to $KOMAK_DATA/export/<project>/:
//   text/<page>.txt         the best text of each page: agreed lines, and machine text for lines not yet checked
//   lines.jsonl             every line with its status, split, final text and the machine readings
//   train.jsonl, test.jsonl agreed lines with an image, for Khana: {image, text, …}; split by the held-out mark
//   images/<split>/<line>.jpg  the line images those files name
//   disputed.jsonl          questions people could not agree on, for a maintainer
//   README.md               what is here, the date, and the held-out rule
//
// Held-out (test) lines are only ever written to test.jsonl and images/test/; the script stops if one would reach
// the training files. Files are written whole and renamed into place; images already there are skipped.

import { mkdirSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataDir, env } from '../shared/env.ts';
import { asksGaf } from '../shared/persian.ts';
import { loadBook, lineImage, splitOf } from '../import/book.ts';

const BOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'bot');

export interface ExportLine {
  page: string; part: string | null; part_page: number | null; page_label: string | null; split: 'train' | 'test';
  ref: string; status: 'open' | 'done' | 'skipped'; level: string; suggested: string; final_text: string | null;
  machines_agreed: number; readings: string | null;
  rules: string | null;   // which rules settled pieces without asking (import/rules.ts), e.g. {"fable":1}
}

/**
 * Rows from the live database (--remote: the bot's read-only admin route, at KOMAK_BOT_URL) or the local one (the
 * file a local `npm run dev` in bot/ keeps, in DATA_DIR or bot/.data).
 */
export async function query<T>(sql: string, remote: boolean): Promise<T[]> {
  if (remote) {
    const res = await fetch(`${env('KOMAK_BOT_URL').replace(/\/$/, '')}/admin/query`,
      { method: 'POST', headers: { 'x-admin-secret': env('ADMIN_SECRET') }, body: sql });
    if (!res.ok) throw new Error(`query failed: ${res.status} ${await res.text()}`);
    return await res.json() as T[];
  }
  const { DatabaseSync } = await import('node:sqlite');
  const file = join(process.env.DATA_DIR || join(BOT, '.data'), 'komak-khan.sqlite');
  if (!existsSync(file)) throw new Error(`no local database at ${file}`);
  const db = new DatabaseSync(file, { readOnly: true });
  try { return db.prepare(sql).all() as T[]; } finally { db.close(); }
}

export function writeAtomic(file: string, content: string | Buffer) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file + '.tmp', content);
  renameSync(file + '.tmp', file);
}

/**
 * Splits lines into the Khana training and test sets. Lines in `notForKhana` (book.json; e.g. p194's Turkish verse,
 * which Khana flags rather than reads) go in neither: they stay in the text only.
 */
export function splitForKhana(lines: ExportLine[], notForKhana: Set<string>): { train: ExportLine[]; test: ExportLine[] } {
  // Lines settled as "not text" have empty text and are left out: an image with no text teaches nothing here.
  const usable = lines.filter(l => l.status === 'done' && l.final_text && l.level !== 'missed' && !notForKhana.has(l.ref));
  const train = usable.filter(l => l.split === 'train');
  const test = usable.filter(l => l.split === 'test');
  return { train, test };
}

export async function exportProject(project: string, remote: boolean): Promise<Record<string, number>> {
  const lines = await query<ExportLine>(`SELECT p.ref AS page, p.part, p.part_page, p.label_fa AS page_label, p.split,
      l.ref, l.status, l.level, l.suggested, l.final_text,
      (l.status = 'done' AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.line_id = l.id)) AS machines_agreed,
      (SELECT json_group_object(r.reader, r.text) FROM readings r WHERE r.line_id = l.id) AS readings, l.rules
    FROM lines l JOIN pages p ON p.id = l.page_id WHERE p.project_id = '${project.replace(/'/g, "''")}'
    ORDER BY p.sort, l.sort`, remote);
  const disputed = await query<{ ref: string; choices: string; answers: string }>(`SELECT t.ref, t.choices,
      (SELECT json_group_array(a.answer) FROM answers a WHERE a.task_id = t.id AND a.answer <> '') AS answers
    FROM tasks t JOIN lines l ON l.id = t.line_id JOIN pages p ON p.id = l.page_id
    WHERE p.project_id = '${project.replace(/'/g, "''")}' AND t.status = 'disputed' ORDER BY t.id`, remote);

  const out = dataDir('export', project);
  // Pages as text: the best text available, so the book reads through even before it is all checked.
  const byPage = new Map<string, ExportLine[]>();
  for (const l of lines) (byPage.get(l.page) ?? byPage.set(l.page, []).get(l.page)!).push(l);
  for (const [page, ls] of byPage) {
    writeAtomic(join(out, 'text', `${page}.txt`), ls.map(l => l.final_text ?? l.suggested).filter(t => t !== '').join('\n') + '\n');
  }

  writeAtomic(join(out, 'lines.jsonl'), lines.map(l => JSON.stringify({
    ...l, machines_agreed: !!l.machines_agreed, checked: l.status === 'done',
    readings: l.readings ? JSON.parse(l.readings) : {},
  })).join('\n') + '\n');

  const { train, test } = splitForKhana(lines, notForKhana(project));
  const gaf = await gafByPeople(project, remote);
  const { images, sourceSplit } = await lineImages(project, new Set([...train, ...test].map(l => l.ref)));
  // A second, independent check: the book folder's own held-out parts must agree with the database's mark.
  const leaked = train.filter(l => sourceSplit.get(l.ref) !== 'train');
  if (leaked.length) throw new Error(`held-out lines would reach the training set: ${leaked.slice(0, 5).map(l => l.ref).join(', ')}`);
  // machines_agreed: all three readings were identical and no person checked the line.
  const pair = (l: ExportLine) => JSON.stringify({ image: `images/${l.split}/${l.ref}.jpg`, text: l.final_text, line: l.ref,
    page: l.page, machines_agreed: !!l.machines_agreed, ...(gaf.has(l.ref) ? { gaf_by_people: true } : {}), ...ruleMarks(l.rules) });
  for (const [split, set] of [['train', train], ['test', test]] as const) {
    for (const l of set) {
      const file = join(out, 'images', split, `${l.ref}.jpg`);
      if (!existsSync(file) && images.has(l.ref)) writeAtomic(file, images.get(l.ref)!);
    }
    writeAtomic(join(out, `${split}.jsonl`), set.filter(l => images.has(l.ref)).map(pair).join('\n') + (set.length ? '\n' : ''));
  }
  writeAtomic(join(out, 'disputed.jsonl'), disputed.map(d => JSON.stringify({
    question: d.ref, choices: JSON.parse(d.choices), answers: JSON.parse(d.answers),
  })).join('\n') + (disputed.length ? '\n' : ''));

  const counts = {
    lines: lines.length,
    checked: lines.filter(l => l.status === 'done').length,
    machines_agreed: lines.filter(l => l.machines_agreed).length,
    train: train.length,
    test: test.length,
    disputed: disputed.length,
    gaf_by_people: [...train, ...test].filter(l => gaf.has(l.ref)).length,
    by_fable: [...train, ...test].filter(l => ruleMarks(l.rules).by_fable).length,
    gaf_by_fable: [...train, ...test].filter(l => ruleMarks(l.rules).gaf_by_fable).length,
  };
  writeAtomic(join(out, 'README.md'), `# ${project}: export of ${new Date().toISOString().slice(0, 10)}

From the ${remote ? 'live' : 'local'} Komak-khan database.

- ${counts.lines} lines; ${counts.checked} agreed (${counts.machines_agreed} of them because all machine readings were
  identical, the rest checked by people).
- text/: each page's best text. Lines not yet agreed appear as the machines' suggested text; lines.jsonl says which.
- train.jsonl: ${counts.train} agreed lines for training. test.jsonl: ${counts.test} agreed lines from held-out pages.
  Lines book.json lists in not_for_khana (another language, for example) are in the text but in neither.
- gaf_by_people (${counts.gaf_by_people} lines): people chose between ک and گ on this line. They answer by sense, so
  the text may write گ where the stroke did not print. Decide at training time whether to use these lines.
- by_fable (${counts.by_fable} lines): part of the line was settled by Fable's reading where at least two other
  machines read the same, and nobody was asked (DECISIONS 78). Fable is not Khana, but it is a machine: decide at
  training time whether to use these lines.
- gaf_by_fable (${counts.gaf_by_fable} lines): the machines differed only in ک/گ and Fable's reading (by sense) was
  taken, as with gaf_by_people.
- disputed.jsonl: ${counts.disputed} questions people did not agree on.

**Held out:** everything in test.jsonl and images/test/ is test data. It must never be used to train Khana.
`);
  return counts;
}

export { asksGaf };   // kept here too: the tests and dataset.ts reach it through this file

/** The book's settled lines where people chose between ک and گ (asksGaf), by line ref. */
export async function gafByPeople(project: string, remote: boolean): Promise<Set<string>> {
  const rows = await query<{ ref: string; choices: string }>(`/* scan ok: export, one book's questions */
    SELECT l.ref, t.choices FROM tasks t JOIN lines l ON l.id = t.line_id
    WHERE t.project_id = '${project.replace(/'/g, "''")}' AND l.status = 'done'`, remote);
  return new Set(rows.filter(r => asksGaf(JSON.parse(r.choices))).map(r => r.ref));
}

/** The lines book.json keeps out of every Khana export, read from the book folder. */
export function notForKhana(project: string): Set<string> {
  return new Set(loadBook(project).book.not_for_khana ?? []);
}

/**
 * The plain line images, and each line's held-out status worked out afresh from the book folder (book.json's
 * held_out_parts and the line's part), independently of what the database says.
 */
export async function lineImages(project: string, wanted: Set<string>) {
  const { book, lines, dir } = loadBook(project);
  const images = new Map<string, Buffer>();
  const sourceSplit = new Map<string, 'train' | 'test'>();
  for (const l of lines) {
    sourceSplit.set(l.line, splitOf(book, l));
    if (wanted.has(l.line)) { const img = lineImage(dir, l); if (img) images.set(l.line, img); }
  }
  return { images, sourceSplit };
}

if (import.meta.main) {
  const project = process.argv[2];
  if (!project) { console.error('usage: node export/export.ts <project> [--remote]'); process.exit(1); }
  const counts = await exportProject(project, process.argv.includes('--remote'));
  console.log(counts, '→', dataDir('export', project));
}

/** The marks a line gets in the exports for what the rules settled without asking (import/rules.ts, DECISIONS 78). */
export function ruleMarks(rules: string | null): { by_fable?: true; gaf_by_fable?: true } {
  const r = rules ? JSON.parse(rules) as Record<string, number> : {};
  return { ...(r.fable ? { by_fable: true as const } : {}), ...(r.gaf ? { gaf_by_fable: true as const } : {}) };
}
