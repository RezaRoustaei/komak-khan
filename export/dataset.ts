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
  // Names only, of people who answered in this book, most answers first.
  const names = await query<{ name: string }>(`SELECT u.credits_name AS name FROM users u WHERE u.credits_name IS NOT NULL
      AND EXISTS (SELECT 1 FROM answers a JOIN tasks t ON t.id = a.task_id WHERE a.user_id = u.id AND t.project_id = '${q}' AND a.answer <> '')
      ORDER BY u.answers DESC`, opts.remote);

  const { train, test } = splitForKhana(lines, notForKhana(id));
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
      settled_by: l.machines_agreed ? 'machines' : 'people',
      people: l.machines_agreed ? 0 : l.people,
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
      by_machines: rows.filter(l => l.machines_agreed).length,
      by_people: rows.filter(l => !l.machines_agreed).length,
      gaf_by_people: rows.filter(l => gaf.has(l.ref)).length,
      pages: pageRows.length,
      pages_complete: pageRows.filter(p => p.complete).length,
    };
  }
  writeAtomic(join(out, 'contributors.txt'), names.map(n => n.name).join('\n') + (names.length ? '\n' : ''));
  writeAtomic(join(out, 'LICENSE'), CC0);

  const { book } = loadBook(id);
  const total = lines.length;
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

${card!.trim()}

## This version

Version ${version}, written ${new Date().toISOString().slice(0, 10)} from Komak-khan's ${opts.remote ? 'live' : 'local'} database.

| | lines | settled by the machines | settled by people | pages with text | pages complete |
| --- | --- | --- | --- | --- | --- |
| train | ${counts.train.lines} | ${counts.train.by_machines} | ${counts.train.by_people} | ${counts.train.pages} | ${counts.train.pages_complete} |
| test (${TEST_LABEL}) | ${counts.test.lines} | ${counts.test.by_machines} | ${counts.test.by_people} | ${counts.test.pages} | ${counts.test.pages_complete} |

The book has ${total} printed lines; the rest are not settled yet and are left out.

## Files

- \`train/lines.jsonl\`, \`test/lines.jsonl\`: one settled line per row: \`image\` (in the split's \`images/\`),
  \`text\`, \`line\`, \`page\`, \`part\`, \`settled_by\` (\`machines\`: the machines read the same letters and most
  of them the same spacing, so nobody was asked; \`people\`: people answered the questions on it), \`people\` (how many), and \`readings\` (each machine's text).
- \`gaf_by_people: true\` (${counts.train.gaf_by_people} train lines, ${counts.test.gaf_by_people} test lines): people chose
  between ک and گ on this line. They chose the word that is meant, so the text may have گ where the print shows
  ک (its second stroke often did not print). Leave these lines out if the model should write only what is inked.
- \`by_fable: true\`: part of the line was settled by the machine reader Fable, where at least two other machines
  read the same and nobody was asked; \`gaf_by_fable: true\`: the machines differed only in ک/گ and Fable's
  reading (by sense) was taken. Spacing and punctuation differences were settled from Fable's line too.
- \`train/pages.jsonl\`, \`test/pages.jsonl\`: each page's text from its settled lines, and whether the page is complete.
- \`contributors.txt\`: the names people asked to be credited with. Nothing else about anyone is in this dataset.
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
