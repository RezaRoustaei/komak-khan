// Writes one version of a book's open dataset: settled line images with their text, for Persian text recognition.
//
//   node export/dataset.ts <book> [--remote] [--version 2026-12-01] [--out <folder>]
//
// Writes $KOMAK_DATA/dataset/<book>/<version>/ (the version defaults to today's date):
//   README.md               the dataset card (book folder's dataset-card.md, with this version's numbers added)
//   LICENSE                 CC0 1.0
//   train/lines.jsonl       settled lines: image, text, how it was settled, the machine readings
//   train/images/<line>.jpg the line images, as the bot shows them (one printed line each, never a whole page)
//   train/pages.jsonl       each page's text, from its settled lines
//   test/…                  the same for held-out parts: evaluation only, do not train on it
//   contributors.txt        names people gave with /name, nothing else about them
//
// Never in the dataset: page images, Telegram ids, anyone's answers, or which person answered what. The only
// numbers about people are how many settled each line.
//
// It refuses to write without a dataset card, and stops if a held-out line would reach train/ (checked against the
// database's mark and, independently, against the book folder). A version once complete is never rewritten; a
// stopped one resumes, skipping images already written.

import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from '../shared/env.ts';
import { bookDir, loadBook } from '../import/book.ts';
import { query, writeAtomic, lineImages, splitForKhana, notForKhana, gafByPeople, ruleMarks, type ExportLine } from './export.ts';
import { gafKey } from '../shared/persian.ts';

/** Sections a dataset card must have, so nobody publishes data without saying what it is and where it falls short. */
export const CARD_SECTIONS = ['What it is', 'Source', 'How it was made', 'Limits', 'Licence'];
const PLACEHOLDER = /PLACEHOLDER|FILL IN|TODO|TBD/i;
export const TEST_LABEL = 'evaluation only, do not train on it';

export function checkCard(card: string | null): string[] {
  if (card === null) return ['no dataset-card.md in the book folder'];
  const problems: string[] = [];
  for (const s of CARD_SECTIONS) {
    if (!new RegExp(`^##\\s+${s}\\s*$`, 'mi').test(card)) problems.push(`dataset card has no "## ${s}" section`);
  }
  if (PLACEHOLDER.test(card)) problems.push('dataset card still has a placeholder');
  return problems;
}

interface DatasetLine extends ExportLine { people: number }

/** One question as it was settled, for the line records (no ids, no answers: only counts and the readings offered). */
interface QuestionRow {
  ref: string; line: string; kind: 'word' | 'line'; named: number; status: string; result: string | null; choices: string;
  known_answer: string | null; machine_answer: string | null; settled_by_rule: string | null; answer_count: number;
  page: string; part: string | null; split: 'train' | 'test';
}
interface AnswerRow { task: string; answer: string; typed: number; at: number; weight: number }

// The rework that brought the new rules live (DECISIONS 78): questions people had answered and that closed then,
// with Fable's vote, closed on this day rather than on the day of their last answer.
const REWORK_AT = Date.UTC(2026, 11, 7, 21, 5) / 1000;
const day = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 10);

/** How each question was settled: who, how many agreed and with what combined weight, and when it closed. */
function settle(q: QuestionRow, answers: AnswerRow[]) {
  const type = q.kind === 'line' ? 'whole_line' : q.named ? 'named_word' : 'boxed_word';
  const offered = JSON.parse(q.choices) as string[];
  if (q.settled_by_rule) return { type, offered, result: q.result, by: `machines:${q.settled_by_rule}`, closed: '2026-12-07' };
  if (q.known_answer !== null) return { type, offered, result: q.result, by: 'maintainer' };
  // An answer that differs from the result only in spacing or ک/گ counts as agreeing (bot/src/agreement.ts).
  const agreeing = answers.filter(a => a.answer !== '' && q.result !== null && (a.answer === q.result || gafKey(a.answer) === gafKey(q.result)));
  const last = Math.max(0, ...answers.filter(a => a.answer !== '').map(a => a.at));
  const withFable = q.machine_answer !== null;
  return {
    type, offered, result: q.result,
    by: withFable ? 'people+fable' : 'people',
    people_agreed: agreeing.length,
    weight: +agreeing.reduce((s, a) => s + a.weight, 0).toFixed(3),
    typed: agreeing.some(a => a.typed === 1),
    closed: day(withFable && last < REWORK_AT ? REWORK_AT : last),
  };
}

export async function exportDataset(id: string, opts: { remote: boolean; version?: string; out?: string }) {
  const cardFile = join(bookDir(id), 'dataset-card.md');
  const card = existsSync(cardFile) ? readFileSync(cardFile, 'utf8') : null;
  const problems = checkCard(card);
  if (problems.length) throw new Error(`no dataset without a card:\n  - ${problems.join('\n  - ')}`);

  const version = opts.version ?? new Date().toISOString().slice(0, 10);
  if (!/^[\w.-]+$/.test(version)) throw new Error('version: letters, digits, dots and hyphens only');
  const out = opts.out ?? dataDir('dataset', id, version);
  const unfinished = join(out, '.unfinished');
  if (existsSync(join(out, 'README.md')) && !existsSync(unfinished)) {
    throw new Error(`version ${version} is already complete at ${out}; a published version is never rewritten`);
  }
  writeAtomic(unfinished, 'this version is still being written\n');

  const q = id.replace(/'/g, "''");
  const lines = await query<DatasetLine>(`SELECT p.ref AS page, p.part, p.part_page, p.label_fa AS page_label, p.split,
      l.ref, l.status, l.level, l.suggested, l.final_text,
      (l.status = 'done' AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.line_id = l.id)) AS machines_agreed,
      (SELECT json_group_object(r.reader, r.text) FROM readings r WHERE r.line_id = l.id) AS readings, l.rules,
      (SELECT COUNT(DISTINCT a.user_id) FROM answers a JOIN tasks t ON t.id = a.task_id
         WHERE t.line_id = l.id AND a.answer <> '') AS people
    FROM lines l JOIN pages p ON p.id = l.page_id WHERE p.project_id = '${q}' ORDER BY p.sort, l.sort`, opts.remote);
  // Every question with its line, and every answer reduced to what the records need: no user id leaves the query.
  const questions = await query<QuestionRow>(`/* scan ok: export, one book's questions */
    SELECT t.ref, l.ref AS line, t.kind, (t.near IS NOT NULL) AS named, t.status, t.result, t.choices, t.known_answer,
      t.machine_answer, t.settled_by_rule, t.answer_count, p.ref AS page, p.part, p.split
    FROM tasks t JOIN lines l ON l.id = t.line_id JOIN pages p ON p.id = l.page_id
    WHERE t.project_id = '${q}' ORDER BY p.sort, l.sort, t.id`, opts.remote);
  const answerRows = await query<AnswerRow>(`/* scan ok: export, one book's answers */
    SELECT t.ref AS task, a.answer, a.typed, a.answered_at AS at,
      MIN(1.0, (u.known_right + 2.0) / (u.known_seen + 2.0)) AS weight
    FROM answers a JOIN tasks t ON t.id = a.task_id JOIN users u ON u.id = a.user_id WHERE t.project_id = '${q}'`, opts.remote);
  const answersOf = new Map<string, AnswerRow[]>();
  for (const a of answerRows) (answersOf.get(a.task) ?? answersOf.set(a.task, []).get(a.task)!).push(a);
  const questionsOf = new Map<string, ReturnType<typeof settle>[]>();
  for (const t of questions.filter(t => t.status === 'done')) {
    (questionsOf.get(t.line) ?? questionsOf.set(t.line, []).get(t.line)!).push(settle(t, answersOf.get(t.ref) ?? []));
  }
  /** people: every piece that differed was settled by people; machines: nobody settled any of it; mixed: both. */
  const settledBy = (l: DatasetLine) => {
    const qs = questionsOf.get(l.ref) ?? [];
    const byPeople = qs.some(x => x.by === 'people' || x.by === 'people+fable' || x.by === 'maintainer');
    const byMachines = qs.some(x => x.by.startsWith('machines:')) || !!l.rules;
    return !byPeople ? 'machines' : byMachines ? 'mixed' : 'people';
  };
  /** A line record's account of how it was settled. For people's questions, the line-level numbers are the
   *  weakest question's (fewest people agreeing, least combined weight) and the latest close. */
  const lineSettlement = (l: DatasetLine) => {
    const qs = questionsOf.get(l.ref) ?? [];
    const by = settledBy(l);
    const people = qs.filter(x => x.by === 'people' || x.by === 'people+fable');
    const machineRules = [...new Set([...Object.keys(l.rules ? JSON.parse(l.rules) : {}), ...qs.filter(x => x.by.startsWith('machines:')).map(x => x.by.slice(9))])];
    return {
      settled_by: by,
      people: by === 'machines' ? 0 : l.people,
      ...(people.length ? {
        people_agreed: Math.min(...people.map(x => x.people_agreed!)),
        weight: Math.min(...people.map(x => x.weight!)),
        typed: people.some(x => x.typed),
        closed: people.map(x => x.closed!).sort().at(-1),
      } : {}),
      ...(machineRules.length ? { machine_rules: machineRules.sort() } : {}),
      ...(qs.length ? { questions: qs } : {}),
    };
  };
  // Names only, of people who answered in this book, most answers first.
  const names = await query<{ name: string }>(`SELECT u.credits_name AS name FROM users u WHERE u.credits_name IS NOT NULL
      AND EXISTS (SELECT 1 FROM answers a JOIN tasks t ON t.id = a.task_id WHERE a.user_id = u.id AND t.project_id = '${q}' AND a.answer <> '')
      ORDER BY u.answers DESC`, opts.remote);

  const skipped = notForKhana(id);
  const { train, test } = splitForKhana(lines, skipped);
  const gaf = await gafByPeople(id, opts.remote);
  const { images, sourceSplit } = await lineImages(id, new Set([...train, ...test].map(l => l.ref)));
  const leaked = train.filter(l => sourceSplit.get(l.ref) !== 'train');
  if (leaked.length) throw new Error(`held-out lines would reach train/: ${leaked.slice(0, 5).map(l => l.ref).join(', ')}`);
  const wrongTest = test.filter(l => sourceSplit.get(l.ref) !== 'test');
  if (wrongTest.length) throw new Error(`the database and the book folder disagree on held-out lines: ${wrongTest.slice(0, 5).map(l => l.ref).join(', ')}`);

  const counts: Record<string, Record<string, number>> = {};
  for (const [split, set] of [['train', train], ['test', test]] as const) {
    const rows = set.filter(l => images.has(l.ref));
    for (const l of rows) {
      const file = join(out, split, 'images', `${l.ref}.jpg`);
      if (!existsSync(file)) writeAtomic(file, images.get(l.ref)!);
    }
    writeAtomic(join(out, split, 'lines.jsonl'), rows.map(l => JSON.stringify({
      image: `images/${l.ref}.jpg`,
      text: l.final_text,
      line: l.ref, page: l.page, part: l.part,
      ...lineSettlement(l),
      readings: l.readings ? JSON.parse(l.readings) : {},
      ...(gaf.has(l.ref) ? { gaf_by_people: true } : {}),
      ...ruleMarks(l.rules),
      ...(split === 'test' ? { use: TEST_LABEL } : {}),
    })).join('\n') + (rows.length ? '\n' : ''));

    // Each page's text from its settled lines, in reading order; a page is complete when every line is settled.
    const pages = new Map<string, ExportLine[]>();
    for (const l of lines.filter(x => x.split === split)) (pages.get(l.page) ?? pages.set(l.page, []).get(l.page)!).push(l);
    const pageRows = [...pages].map(([page, ls]) => {
      // A line settled as "not text" (an ornament) is settled with empty text: it counts, but adds no text.
      const settled = ls.filter(l => l.status === 'done' && l.final_text !== null);
      return { page, part: ls[0].part, label: ls[0].page_label, complete: settled.length === ls.length,
        lines: ls.length, lines_settled: settled.length, text: settled.map(l => l.final_text).filter(Boolean).join('\n'),
        ...(split === 'test' ? { use: TEST_LABEL } : {}) };
    }).filter(p => p.lines_settled > 0);
    writeAtomic(join(out, split, 'pages.jsonl'), pageRows.map(p => JSON.stringify(p)).join('\n') + (pageRows.length ? '\n' : ''));
    if (split === 'test') writeAtomic(join(out, 'test', 'EVALUATION-ONLY.txt'),
      `Everything in this folder is held out for evaluation only. Do not train on it, nor on anything derived from it.\n`);
    counts[split] = {
      lines: rows.length,
      by_machines: rows.filter(l => settledBy(l) === 'machines').length,
      by_people: rows.filter(l => settledBy(l) === 'people').length,
      by_mixed: rows.filter(l => settledBy(l) === 'mixed').length,
      gaf_by_people: rows.filter(l => gaf.has(l.ref)).length,
      pages: pageRows.length,
      pages_complete: pageRows.filter(p => p.complete).length,
    };
  }
  writeAtomic(join(out, 'contributors.txt'), names.map(n => n.name).join('\n') + (names.length ? '\n' : ''));
  writeAtomic(join(out, 'LICENSE'), CC0);

  const { book, lines: bookLines } = loadBook(id);
  const total = lines.length;
  const readingsOf = new Map(lines.map(l => [l.ref, l.readings ? JSON.parse(l.readings) : {}]));

  // The questions people did not agree on, with everything that was offered. No answers, no people.
  const disputed = questions.filter(t => t.status === 'disputed').map(t => ({
    question: t.ref.slice(id.length + 1), line: t.line, page: t.page, part: t.part,
    type: t.kind === 'line' ? 'whole_line' : t.named ? 'named_word' : 'boxed_word',
    offered: JSON.parse(t.choices), readings: readingsOf.get(t.line) ?? {}, answers: t.answer_count,
    ...(skipped.has(t.line) ? { not_for_khana: true } : {}),
    ...(t.split === 'test' ? { use: TEST_LABEL } : {}),
  }));
  writeAtomic(join(out, 'disputed.jsonl'), disputed.map(d => JSON.stringify(d)).join('\n') + (disputed.length ? '\n' : ''));

  // Two lists Khana asked for apart from the splits: page p194's Turkish lines (never in train/ or test/), and the
  // lines that name the satirical column «چرند و پرند» (its headings, and lines that mention it). Where each
  // column ends is not recorded anywhere, so its body lines are not listed: see README.
  const lineRow = (ref: string) => { const l = byRef.get(ref)!; return { line: ref, page: l.page, part: l.part, status: l.status,
    text: l.status === 'done' ? l.final_text : null, suggested: l.suggested, split: l.split,
    in_dataset: train.some(x => x.ref === ref) ? 'train' : test.some(x => x.ref === ref) ? 'test' : null }; };
  const byRef = new Map(lines.map(l => [l.ref, l]));
  const turkish = lines.filter(l => l.page === 'p194' && skipped.has(l.ref)).map(l => lineRow(l.ref));
  const HEADING = /^\s*چرند\S*\s+(و\s+)?پرند\S*\s*$/;
  const charand = bookLines.filter(l => /چرند/.test(l.suggested) && byRef.has(l.line))
    .map(l => ({ ...lineRow(l.line), basis: HEADING.test(l.suggested) ? 'heading' : 'mentions', has_image: !!l.image }));
  writeAtomic(join(out, 'lists', 'p194-turkish.jsonl'), turkish.map(r => JSON.stringify(r)).join('\n') + '\n');
  writeAtomic(join(out, 'lists', 'charand-parand.jsonl'), charand.map(r => JSON.stringify(r)).join('\n') + '\n');

  writeAtomic(join(out, 'dataset-card.md'), card!.trim() + '\n');
  const c = counts;
  writeAtomic(join(out, 'README.md'), `---
license: cc0-1.0
language: [fa]
task_categories: [image-to-text]
pretty_name: "Komak-khan: ${book.title_en ?? book.title_fa}"
configs:
  - config_name: train
    data_files: train/lines.jsonl
  - config_name: test (${TEST_LABEL})
    data_files: test/lines.jsonl
---

# ${book.title_en ?? book.title_fa}: settled lines, version ${version}

Written ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC from Komak-khan's ${opts.remote
  ? `production database (read only, through the bot's read-only query route; ${answerRows.length} answers at the time)`
  : 'local database'}. What the dataset is, its sources and limits: \`dataset-card.md\`. Licence: CC0 (\`LICENSE\`).

| | lines | people | mixed | machines | pages with text | pages complete |
| --- | --- | --- | --- | --- | --- | --- |
| train | ${c.train.lines} | ${c.train.by_people} | ${c.train.by_mixed} | ${c.train.by_machines} | ${c.train.pages} | ${c.train.pages_complete} |
| test (${TEST_LABEL}) | ${c.test.lines} | ${c.test.by_people} | ${c.test.by_mixed} | ${c.test.by_machines} | ${c.test.pages} | ${c.test.pages_complete} |

The book has ${total} printed lines; the rest are not settled yet and are left out. Issues 6, 17 and 31 are only in
\`test/\`. \`disputed.jsonl\`: ${disputed.length} questions people did not agree on.

## Line records (\`train/lines.jsonl\`, \`test/lines.jsonl\`)

As in 2026-11-29: \`image\`, \`text\`, \`line\`, \`page\`, \`part\`, \`people\` (how many people answered on the
line), \`readings\` (each machine's full line), \`gaf_by_people\`, \`use\` (test). What is new or changed:

- \`settled_by\` now has three values. \`people\`: every piece of the line that the machines read differently was
  settled by people. \`machines\`: nobody settled any of it (the machines read it alike, or a rule settled the
  differences). \`mixed\`: people settled some questions and machine rules the rest. The machine rules
  (\`machine_rules\`) are not a majority vote: since 2026-12-07 spacing, punctuation and letter forms
  (\`typography\`) and ک/گ alone (\`gaf\`) are taken from Fable's line, a piece where Fable and two other readers
  agree is taken without asking in training issues (\`fable\`), and what only Khana read is dropped (\`single\`).
  In 2026-11-29 a line counted as \`people\` as soon as it had a question, and \`mixed\` did not exist.
- For lines with people's questions: \`people_agreed\` and \`weight\` (the question with the fewest people
  agreeing on the line, and its people's combined reliability weight, each person 0 to 1 from their known-answer
  record as it stands today), \`typed\` (someone who agreed typed the reading rather than choosing it), and
  \`closed\` (the day the line's last question closed).
- \`questions\`: each settled question on the line: \`type\` (\`boxed_word\`: one or more words boxed;
  \`named_word\`: the whole line shown and the word named by its neighbours, since 2026-12-07; \`whole_line\`),
  \`offered\` (the machine readings shown as choices), \`result\`, \`by\` (\`people\`; \`people+fable\`: in
  held-out issues Fable's reading counted as one vote, so one agreeing person settled it; \`maintainer\`; or
  \`machines:<rule>\`), and for people's questions \`people_agreed\`, \`weight\`, \`typed\`, \`closed\`.
  Questions closed by Fable's vote when the rules changed are dated 2026-12-07.
- \`by_fable\`, \`gaf_by_fable\`: as in the export notes since 2026-12-07 (Fable's reading settled part of the line).
- A boxed word was shown as a crop of a few words until 2026-12-07, and on the whole line since.

People chose the word that is meant, not always the word that is printed: they were never told to label a
misprint as printed. \`gaf_by_people\` marks the ک/گ cases; other corrections by sense are not marked.

Questions with a maintainer's known answer (\`by: maintainer\`) count as people in \`settled_by\`. Where the
machine rules took Fable's line, Fable sometimes writes two printed words with no space or joining mark between
them; where the first ends in a connecting letter, the letters then join where the print keeps them apart.

## Other files

- \`disputed.jsonl\`: question, line, page, part, \`type\`, \`offered\`, every machine \`readings\`, and how
  many answers it had (\`answers\`); never the answers themselves. Page p194's Turkish questions are here too, set
  aside for a reader of Turkish (\`not_for_khana\`).
- \`lists/p194-turkish.jsonl\`: the ${turkish.length} Turkish lines of page p194, with their current text. They
  are in neither split.
- \`lists/charand-parand.jsonl\`: the ${charand.length} lines whose text names the column «چرند و پرند»
  (\`basis\`: \`heading\` or \`mentions\`). Most headings were missed by the line finder (no image). The
  column's body lines are not listed: where each column ends is not in the data, and the line order around the
  missed headings is not reliable enough to guess it.
- \`contributors.txt\`: the names people asked to be credited with, unchanged in kind.
- **\`test/\` is ${TEST_LABEL}.**
`);
  rmSync(unfinished);
  return { out, version, counts, contributors: names.length };
}

const CC0 = `Creative Commons Zero v1.0 Universal (CC0 1.0) Public Domain Dedication

To the extent possible under law, the contributors to this dataset have waived all copyright and related or
neighbouring rights to it.

The full legal code: https://creativecommons.org/publicdomain/zero/1.0/legalcode
`;

if (import.meta.main) {
  const id = process.argv[2];
  const arg = (name: string) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  if (!id) { console.error('usage: node export/dataset.ts <book> [--remote] [--version <v>] [--out <folder>]'); process.exit(1); }
  try {
    const r = await exportDataset(id, { remote: process.argv.includes('--remote'), version: arg('--version'), out: arg('--out') });
    console.log(r.counts, `${r.contributors} names →`, r.out);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
