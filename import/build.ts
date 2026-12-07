// Builds one book's import from its book folder: question images and an SQL file for the bot's database.
//
//   node import/build.ts <book id>            e.g. node import/build.ts sur-esrafil
//   node import/build.ts <book id> --check    report what the import would make; write nothing
//
// Reads $KOMAK_DATA/books/<id>/ (see README.md, "Book folders"). A book whose folder has problems (no rights note,
// no takedown contact, a held-out part with no lines, …) is refused, so it can never reach the bot.
//
// Output goes to $KOMAK_DATA/build/<id>/: images/<line>/<question>.jpg and import.sql. Images already built the
// same way are skipped, so a stopped build resumes where it was. The SQL only inserts rows that are not there yet
// (by ref), so loading it again never duplicates or overwrites people's work.

import { mkdirSync, existsSync, writeFileSync, renameSync, readFileSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { dataDir } from '../shared/env.ts';
import { RECOUNT } from '../shared/counts.ts';
import { marksKey, withoutUnsure } from '../shared/persian.ts';
import { planLine, type Doubt } from './align.ts';
import { rule, type RuleName } from './rules.ts';
import { measureInk, lineImage as drawLine } from './box.ts';
import { tessWords, locate, doubtBox, wordGaps, type Located, type TessWord } from './locate.ts';
import { loadBook, lineImage, splitOf, type Book, type BookLine } from './book.ts';

/** How many people each kind of doubt needs: [weighted matching answers to close, most people to ask]. */
export function answersFor(doubt: Doubt, b: Book): [number, number] {
  switch (doubt) {
    case 'marks':    return [1, 2];   // the letters are certain; one person picks the spelling
    case 'majority': return [1, 2];   // a person confirms or overrules the majority
    case 'single':   return [2, 3];
    case 'letters':  return [b.answers_needed, b.answers_max];
    case 'none':     return [2, 4];   // typed answers match less often
  }
}

/** Same order for the same task on every build, but not "most likely first", so tapping the top button is no shortcut. */
function shuffle<T>(items: T[], seed: string): T[] {
  const out = [...items];
  let h = createHash('sha256').update(seed).digest().readUInt32LE(0);
  for (let i = out.length - 1; i > 0; i--) {
    h = (Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    const j = h % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * How far the machine readings agree, for the record: all the same, marks only, a majority, or none. Readers'
 * "unsure" marks are not differences; ک/گ, dashes and brackets count as marks (shared/persian.ts, marksKey).
 */
export function levelOf(line: Pick<BookLine, 'image' | 'readings'>): string {
  if (!line.image) return 'missed';
  const texts = Object.values(line.readings).filter(t => t.trim() !== '').map(withoutUnsure);
  if (texts.length >= 2 && new Set(texts).size === 1) return 'all';
  const keys = texts.map(marksKey);
  if (texts.length >= 2 && new Set(keys).size === 1) return 'marks';
  const counts = new Map<string, number>();
  for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
  return Math.max(0, ...counts.values()) >= 2 ? 'two' : 'differ';
}

/** One question as the import makes it. Its image is drawn only when asked for (`draw`). */
export interface PlannedTask {
  ref: string;                 // e.g. 'sur-esrafil/p53-017/w1'
  kind: 'word' | 'line';
  doubt: Doubt;
  word_from: number | null; word_to: number | null;
  box_x0: number | null; box_x1: number | null;   // fractions of the image width
  image_key: string;           // e.g. 'sur-esrafil/p53-017/w1.jpg'
  choices: string[];           // in the order shown
  machine_answer: string | null;   // Fable's reading where it counts as one vote (rules.ts, rule 3, held-out parts)
  near: string | null;             // JSON [before, after]: no sure box, so the whole line and the word's neighbours
  answers_needed: number; answers_max: number;
  drawing: string;             // which drawing the image is, so a changed box is redrawn
  draw: () => Promise<Buffer>;
}

export type LinePart = { t: string } | { task: string };

/** One line as the import makes it: its row in `lines` and its questions. */
export interface PlannedLine {
  line: BookLine;
  sort: number;
  split: 'train' | 'test';
  width: number | null; height: number | null;
  level: string;
  parts: LinePart[];
  finalText: string | null;
  status: 'open' | 'done' | 'skipped';
  tasks: PlannedTask[];
  rules: Partial<Record<RuleName, number>>;   // pieces the machines settled without asking, by rule (rules.ts)
}

/** Works out every line's questions from the book folder, line by line, without writing anything. */
export async function* planLines(id: string, book: Book, lines: BookLine[], dir: string): AsyncGenerator<PlannedLine> {
  for (const [sort, line] of lines.entries()) {
    const split = splitOf(book, line);
    const image = lineImage(dir, line);
    // Letter forms are folded for the questions only: a reader stored verbatim (Fable writes the Arabic ك the type
    // shows) must not offer «یك» beside «یک», which look the same to people. ک and گ are not folded: they are letters.
    const readings = Object.entries(line.readings).map(([reader, text]) => ({ reader, text: foldForms(text) }));
    const plan = image ? planLine(line.suggested, readings) : null;
    const ink = image ? await measureInk(image) : null;
    // Where the words are, read by Tesseract only for lines with a word question (locate.ts).
    let tw: TessWord[] | null = null, loc: Located[] | null = null;
    const tess = () => tw ??= tessWords(join(dir, line.image!), join(dataDir('build', id), 'tess', `${line.line}.tsv`), dataDir('tessdata'));
    const located = () => loc ??= locate(plan!.pivot, tess());
    const parts: LinePart[] = [];
    const tasks: PlannedTask[] = [];
    const rules: Partial<Record<RuleName, number>> = {};
    const addTask = (kind: 'word' | 'line', ref: string, choices: string[], doubt: Doubt,
                     words?: { from: number; to: number }, machine?: string) => {
      // A word's box only where it is sure; otherwise the whole line, and the caption names the word's neighbours.
      const placed = kind === 'word' ? doubtBox(plan!.pivot, located(), words!.from, words!.to, ink!.height, ink!) : null;
      const box = placed?.sure ? { x0: Math.max(0, placed.x0), x1: Math.min(ink!.width - 1, placed.x1) } : null;
      const near = kind === 'word' && !box ? JSON.stringify(neighbours(plan!.pivot, words!.from, words!.to)) : null;
      // With Fable's reading as one vote, one person who answers the same settles it.
      const [needed, max] = machine !== undefined ? [2, book.answers_max] : answersFor(doubt, book);
      tasks.push({
        ref: `${id}/${ref}`, kind, doubt,
        word_from: words?.from ?? null, word_to: words?.to ?? null,
        box_x0: box ? +(box.x0 / ink!.width).toFixed(4) : null, box_x1: box ? +(box.x1 / ink!.width).toFixed(4) : null,
        image_key: `${id}/${ref}.jpg`, choices: shuffle(choices, ref), machine_answer: machine ?? null, near,
        answers_needed: needed, answers_max: max,
        drawing: createHash('sha1').update(image!).update(JSON.stringify(['whole-line', kind, box])).digest('hex').slice(0, 16),
        // Always the whole line, the box drawn on it: a crop of a few words is often impossible to read in old
        // print without the sentence around it (owner, 2026-12-07).
        draw: () => drawLine(image!, ink!, box ?? undefined, wordGaps(tess())),
      });
      parts.push({ task: `${id}/${ref}` });
    };

    const heldOut = split === 'test';
    let dropped = false;   // the whole line was read by Khana alone: not text (rules.ts, rule 4)
    const agree = (text: string) => {
      if (text === '') return;   // a piece left out (rules.ts, rule 4)
      const last = parts[parts.length - 1];
      if (last && 't' in last) last.t += ' ' + text; else parts.push({ t: text });
    };
    if (!plan) {
      parts.push({ t: line.suggested });
    } else if (plan.wholeLine) {
      const w = plan.wholeLine;
      const r = rule(w.choices, w.doubt, w.byReader, heldOut);
      if ('agreed' in r) { agree(r.agreed); rules[r.by] = (rules[r.by] ?? 0) + 1; dropped = r.by === 'single'; }
      else addTask('line', `${line.line}/line`, r.choices, r.doubt, undefined, r.machine);
    } else {
      for (const piece of plan.pieces) {
        if (piece.agreed !== undefined) { agree(piece.agreed); continue; }
        const r = rule(piece.choices!, piece.doubt!, piece.byReader ?? {}, heldOut);
        if ('agreed' in r) { agree(r.agreed); rules[r.by] = (rules[r.by] ?? 0) + 1; }
        else addTask('word', `${line.line}/w${piece.from}`, r.choices, r.doubt, piece, r.machine);
      }
    }
    const done = plan !== null && tasks.length === 0 && !dropped;
    yield {
      line, sort, split, width: ink?.width ?? null, height: ink?.height ?? null, level: levelOf(line), parts,
      finalText: done ? parts.map(x => 't' in x ? x.t : '').join(' ') : null,
      status: !plan || dropped ? 'skipped' : done ? 'done' : 'open', tasks, rules,
    };
  }
}

/** Writes a question's image into `imgDir` unless the same drawing is already there; updates the manifest. */
export async function writeImage(imgDir: string, manifest: Record<string, string>, t: PlannedTask): Promise<void> {
  const ref = t.image_key.slice(t.image_key.indexOf('/') + 1).replace(/\.jpg$/, '');
  const file = join(imgDir, `${ref}.jpg`);
  if (existsSync(file) && manifest[ref] === t.drawing) return;
  const img = await t.draw();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file + '.tmp', img);
  renameSync(file + '.tmp', file);   // a half-written image never looks finished
  manifest[ref] = t.drawing;
}

/** The nearest words with letters before and after words [from, to), to name a word shown without a box. */
export function neighbours(pivot: string[], from: number, to: number): [string | null, string | null] {
  const letters = (w: string) => /[\u0620-\u064a\u067e-\u06d3\u06f0-\u06f9]/.test(w);
  let b = from - 1; while (b >= 0 && !letters(pivot[b])) b--;
  let a = to; while (a < pivot.length && !letters(pivot[a])) a++;
  return [b >= 0 ? pivot[b] : null, a < pivot.length ? pivot[a] : null];
}

/** Arabic letter forms to Persian ones (ك ي ى), nothing else. */
export const foldForms = (s: string) => s.replace(/ك/g, 'ک').replace(/[يى]/g, 'ی');

export const q = (v: string | number | null | undefined): string =>
  v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${v.replace(/'/g, "''")}'`;

/**
 * Marks the book's lines that stay out of Khana's data (book.json `not_for_khana`) and clears the mark on all the
 * others, so the server's nightly open answers can leave them out without the book folder (migration 0006).
 */
export const notForKhanaSql = (id: string, refs: string[] = []) =>
  `/* scan ok: import, one book's lines */ UPDATE lines SET not_for_khana = (ref IN (${refs.map(q).join(', ')}))
  WHERE page_id IN (SELECT id FROM pages WHERE project_id = ${q(id)});`;

/** lines.rules: which rules settled pieces of the line without asking, e.g. {"fable":1,"gaf":1}; NULL for none. */
export const rulesJson = (r: Partial<Record<RuleName, number>>) => Object.keys(r).length ? JSON.stringify(r) : null;

/** The id of a book's line, by its ref, as an SQL expression. */
export const lineIdSql = (id: string, ref: string) =>
  `(SELECT l.id FROM lines l JOIN pages pg ON pg.id = l.page_id WHERE pg.project_id = ${q(id)} AND l.ref = ${q(ref)})`;

export const taskColumns = '(ref, project_id, part, line_id, kind, doubt, word_from, word_to, box_x0, box_x1, image_key, choices, machine_answer, near, answers_needed, answers_max)';

/** A planned question's values for `taskColumns`, with the line id given as an SQL expression. */
export function taskValues(t: PlannedTask, part: string, lineIdExpr: string): string {
  const project = t.ref.slice(0, t.ref.indexOf('/'));
  const frac = (x: number | null) => x === null ? 'NULL' : x.toFixed(4);
  return `(${q(t.ref)}, ${q(project)}, ${q(part)}, ${lineIdExpr}, ${q(t.kind)}, ${q(t.doubt)}, ${q(t.word_from)}, ${q(t.word_to)}, ${frac(t.box_x0)}, ${frac(t.box_x1)}, ${q(t.image_key)}, ${q(JSON.stringify(t.choices))}, ${q(t.machine_answer)}, ${q(t.near)}, ${t.answers_needed}, ${t.answers_max})`;
}

export interface BuildResult {
  lines: number; questions: number; outDir: string; problems: string[];
  byDoubt: Record<string, number>; linesDone: number; testLines: number; testQuestions: number;
}

export async function build(id: string, opts: { check?: boolean } = {}): Promise<BuildResult> {
  const { book, lines, dir, problems } = loadBook(id);
  if (problems.length && !opts.check) {
    throw new Error(`book "${id}" is not ready to import:\n  - ${problems.join('\n  - ')}`);
  }
  const write = !opts.check;
  const outDir = dataDir('build', id);
  const imgDir = join(outDir, 'images');
  // Which drawing each image was made from, so a changed box or line is redrawn rather than skipped.
  const manifestFile = join(outDir, 'images.json');
  const manifest: Record<string, string> = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : {};
  if (write) mkdirSync(imgDir, { recursive: true });

  const sql: string[] = [
    `-- Import for book ${id}. Generated by import/build.ts; safe to load more than once.`,
    `INSERT INTO projects (id, title_fa, title_en, about_fa, answers_needed, answers_max, rights_note, takedown_contact)
VALUES (${q(id)}, ${q(book.title_fa)}, ${q(book.title_en)}, ${q(book.about_fa)}, ${book.answers_needed}, ${book.answers_max}, ${q(book.rights_note)}, ${q(book.takedown_contact)})
ON CONFLICT (id) DO UPDATE SET title_fa = excluded.title_fa, title_en = excluded.title_en, about_fa = excluded.about_fa,
  rights_note = excluded.rights_note, takedown_contact = excluded.takedown_contact;`,
  ];
  const pagesSeen = new Map<string, number>();
  const partsSeen = new Set<string>();
  const current = new Set<string>();   // the questions this build makes, by ref (without the book id)
  const byDoubt: Record<string, number> = {};
  let questions = 0, linesDone = 0, testLines = 0, testQuestions = 0;
  const lineId = (ref: string) => lineIdSql(id, ref);

  for await (const pl of planLines(id, book, lines, dir)) {
    const { line, sort, split } = pl;
    if (split === 'test') testLines++;
    const part = line.part ?? '';
    if (!partsSeen.has(part)) {
      partsSeen.add(part);
      // Parts arrive closed unless book.json lists them in open_parts; after that a maintainer opens and closes
      // them (DEPLOY.md), and loading again never changes it.
      const open = (book.open_parts ?? []).includes(part) ? 1 : 0;
      sql.push(`INSERT OR IGNORE INTO parts (project_id, part, label_fa, sort, open) VALUES (${q(id)}, ${q(part)}, ${q(line.part_label ?? (part || book.title_fa))}, ${partsSeen.size}, ${open});`);
    }
    if (!pagesSeen.has(line.page)) {
      pagesSeen.set(line.page, pagesSeen.size);
      sql.push(`INSERT OR IGNORE INTO pages (project_id, ref, part, part_page, label_fa, split, sort) VALUES (${q(id)}, ${q(line.page)}, ${q(line.part)}, ${q(line.part_page)}, ${q(line.page_label)}, ${q(split)}, ${pagesSeen.get(line.page)});`);
    }
    for (const t of pl.tasks) {
      current.add(t.ref.slice(id.length + 1));
      if (write) await writeImage(imgDir, manifest, t);
      byDoubt[`${t.kind}:${t.doubt}`] = (byDoubt[`${t.kind}:${t.doubt}`] ?? 0) + 1;
      questions++;
      if (split === 'test') testQuestions++;
    }
    if (pl.status === 'done') linesDone++;
    sql.push(`INSERT OR IGNORE INTO lines (page_id, ref, sort, width, height, level, suggested, parts, final_text, status, rules) VALUES ((SELECT id FROM pages WHERE project_id = ${q(id)} AND ref = ${q(line.page)}), ${q(line.line)}, ${sort}, ${q(pl.width)}, ${q(pl.height)}, ${q(pl.level)}, ${q(line.suggested)}, ${q(JSON.stringify(pl.parts))}, ${q(pl.finalText)}, ${q(pl.status)}, ${q(rulesJson(pl.rules))});`);
    for (const [reader, text] of Object.entries(line.readings)) {
      sql.push(`INSERT OR IGNORE INTO readings (line_id, reader, text) VALUES (${lineId(line.line)}, ${q(reader)}, ${q(text)});`);
    }
    for (const t of pl.tasks) sql.push(`INSERT OR IGNORE INTO tasks ${taskColumns} VALUES ${taskValues(t, part, lineId(line.line))};`);
    if ((sort + 1) % 2000 === 0) {
      console.log(`  ${sort + 1} lines, ${questions} questions`);
      if (write) writeFileSync(manifestFile, JSON.stringify(manifest));   // a save point for the images
    }
  }

  if (write) {
    // Images of questions an earlier build made and this one does not (a rule or reading changed) are removed, so
    // the upload sends only current questions.
    for (const ref of Object.keys(manifest)) if (!current.has(ref)) delete manifest[ref];
    const prune = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) { prune(p); if (readdirSync(p).length === 0) rmdirSync(p); }
        else if (e.name.endsWith('.jpg') && !current.has(relative(imgDir, p).split('\\').join('/').replace(/\.jpg$/, ''))) unlinkSync(p);
      }
    };
    prune(imgDir);
    writeFileSync(manifestFile, JSON.stringify(manifest));
    sql.push(notForKhanaSql(id, book.not_for_khana));
    sql.push(RECOUNT + ';');   // the parts' progress counts, from what was just imported
    writeFileSync(join(outDir, 'import.sql.tmp'), sql.join('\n') + '\n');
    renameSync(join(outDir, 'import.sql.tmp'), join(outDir, 'import.sql'));
  }
  return { lines: lines.length, questions, outDir, problems, byDoubt, linesDone, testLines, testQuestions };
}

if (import.meta.main) {
  const id = process.argv[2];
  const check = process.argv.includes('--check');
  if (!id) { console.error('usage: node import/build.ts <book id> [--check]'); process.exit(1); }
  try {
    const r = await build(id, { check });
    if (check) {
      console.log(r.problems.length ? `NOT READY to import:\n  - ${r.problems.join('\n  - ')}` : 'ready to import');
      console.log(`would make ${r.questions} questions from ${r.lines} lines (${r.linesDone} lines need none);`,
        `held out: ${r.testLines} lines, ${r.testQuestions} questions`);
      console.log(r.byDoubt);
    } else {
      console.log(`${r.lines} lines, ${r.questions} questions → ${r.outDir}`);
    }
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
