// What people have given, open to everyone: every question people settled, as the image they were shown and the
// reading they agreed on. Only that: the machines' own readings and the lines they settled without asking are not
// published here, since they are not people's work. The server writes the files every night, at start-up and on
// /admin/open (server.ts), under open/ beside the images; the landing page reads open/index.json.
//
//   open/<book>-answers.zip    README.md, LICENSE (CC0), train.jsonl, test.jsonl, images/<split>/<n>.jpg
//   open/<book>-answers.jsonl  the same records without the images
//   open/index.json            what is there, with counts and the date, and the lines people settled lately
//
// Held-out questions (Khana's evaluation set, CLAUDE.md) go only to test.jsonl and images/test/, and every record
// says its split. Lines the book keeps out of Khana's data (lines.not_for_khana, e.g. another language) are left out
// altogether, as in the exports; questions where people chose between ک and گ carry `gaf_by_people`, as there
// (DECISIONS 73, 74). Files in open/ that a run did not write are removed, so nothing stale stays downloadable.

import { rmSync, statSync } from 'node:fs';
import { NOT_TEXT, asksGaf } from '../../shared/persian.ts';
import type { Sql } from './sqlite.ts';
import type { Files } from './files.ts';
import { ZipWriter } from './zip.ts';

const FRESH = 3;   // lines shown on the page

interface Settled {
  id: number; ref: string; kind: string; result: string; choices: string; by_maintainer: number; image_key: string | null;
  page: string; page_label: string | null; part: string | null; split: 'train' | 'test'; line: string;
  people: number; typed: number | null;
}

export interface OpenBook {
  id: string; title_fa: string; questions: number; answers: number; zip: string; jsonl: string; zip_bytes: number;
}
export interface Fresh { task: number; book: string; label: string | null; text: string; answer: string; at: number }
export interface OpenIndex { as_of: string; books: OpenBook[]; fresh: Omit<Fresh, 'at'>[] }

/** Writes every open book's files and the index, and returns the index. Reads each book's settled questions once. */
export async function writeOpen(db: Sql, files: Files): Promise<OpenIndex> {
  const now = new Date();
  const { results: projects } = await db.prepare(
    `SELECT id, title_fa FROM projects WHERE status = 'open' ORDER BY sort, id`).all<{ id: string; title_fa: string }>();
  const books: OpenBook[] = [];
  const fresh: Fresh[] = [];
  const written = new Set(['index.json']);
  const enc = (s: string) => new TextEncoder().encode(s);
  const jl = (a: string[]) => a.join('\n') + (a.length ? '\n' : '');
  for (const p of projects) {
    const { results: rows } = await db.prepare(`/* scan ok: nightly open answers */
      SELECT t.id, t.ref, t.kind, t.result, t.choices, t.known_answer IS NOT NULL AS by_maintainer, t.image_key,
        pg.ref AS page, pg.label_fa AS page_label, pg.part, pg.split, l.ref AS line,
        (SELECT COUNT(*) FROM answers a WHERE a.task_id = t.id AND a.answer <> '') AS people,
        (SELECT MAX(a.typed) FROM answers a WHERE a.task_id = t.id AND a.answer = t.result) AS typed
      FROM tasks t JOIN lines l ON l.id = t.line_id JOIN pages pg ON pg.id = l.page_id
      WHERE t.project_id = ? AND t.status = 'done' AND t.result IS NOT NULL AND l.not_for_khana = 0 AND t.settled_by_rule IS NULL
      ORDER BY t.id`).bind(p.id).all<Settled>();

    const zipName = `${p.id}-answers.zip`, jsonlName = `${p.id}-answers.jsonl`;
    const zip = new ZipWriter(files.local(`open/${zipName}`), now);
    const lines: Record<'train' | 'test', string[]> = { train: [], test: [] };
    try {
      for (const r of rows) {
        const obj = r.image_key ? await files.get(r.image_key) : null;
        const image = obj ? `images/${r.split}/${r.id}.jpg` : null;
        if (obj) zip.add(image!, new Uint8Array(await obj.arrayBuffer()));
        lines[r.split].push(JSON.stringify({
          id: r.ref, image, kind: r.kind,
          text: r.result === NOT_TEXT ? '' : r.result, not_text: r.result === NOT_TEXT,
          people: r.people, typed: Boolean(r.typed), settled_by: r.by_maintainer ? 'maintainer' : 'people',
          ...(asksGaf(JSON.parse(r.choices)) ? { gaf_by_people: true } : {}),
          page: r.page, page_label: r.page_label, part: r.part, line: r.line,
          // Khana's evaluation set: for testing only, never for training.
          split: r.split,
        }));
      }
      zip.add('README.md', enc(readme(p.title_fa, now, lines.train.length, lines.test.length)));
      zip.add('LICENSE', enc(CC0));
      zip.add('train.jsonl', enc(jl(lines.train)));
      zip.add('test.jsonl', enc(jl(lines.test)));
      zip.finish();
    } catch (err) { zip.abandon(); throw err; }
    await files.put(`open/${jsonlName}`, enc(jl([...lines.train, ...lines.test])).buffer as ArrayBuffer);
    written.add(zipName).add(jsonlName);
    books.push({
      id: p.id, title_fa: p.title_fa, questions: rows.length, answers: rows.reduce((n, r) => n + r.people, 0),
      zip: `/open/${zipName}`, jsonl: `/open/${jsonlName}`, zip_bytes: statSync(files.local(`open/${zipName}`)).size,
    });

    // Lines people settled lately, newest first: the question as it was asked, and the line it became.
    const { results: recent } = await db.prepare(`/* scan ok: nightly open answers */
      SELECT t.id AS task, pg.label_fa AS label, l.final_text AS text, t.result AS answer, MAX(a.answered_at) AS at
      FROM answers a JOIN tasks t ON t.id = a.task_id JOIN lines l ON l.id = t.line_id JOIN pages pg ON pg.id = l.page_id
      WHERE t.project_id = ? AND t.status = 'done' AND l.status = 'done' AND a.answer <> '' AND t.image_key IS NOT NULL
        AND l.final_text <> '' AND t.result <> ?
      GROUP BY l.id ORDER BY at DESC LIMIT ${FRESH}`).bind(p.id, NOT_TEXT).all<Fresh>();
    for (const r of recent) fresh.push({ task: r.task, book: p.id, label: r.label, text: r.text, answer: r.answer, at: r.at });
  }
  fresh.sort((a, b) => b.at - a.at);
  const index: OpenIndex = { as_of: now.toISOString(), books, fresh: fresh.slice(0, FRESH).map(({ at: _, ...f }) => f) };
  await files.put('open/index.json', enc(JSON.stringify(index)).buffer as ArrayBuffer);
  // Anything else in open/ is an older kind of file or a book no longer open: not to be served any more.
  for (const f of await files.list('open')) if (!written.has(f)) rmSync(files.local(`open/${f}`), { force: true });
  return index;
}

function readme(title: string, now: Date, train: number, test: number): string {
  return `# Komak-khan: ${title}, the answers people gave

${train + test} questions settled by people in the Telegram bot Komak-khan, as of ${now.toISOString().slice(0, 10)}.
Written again every night; this file says the date. Licence: CC0 (LICENSE).

## What it is

Machines read each printed line of the book. Where they disagreed about a word, the bot showed people the line
with that word boxed and their readings as buttons; people chose one, or typed what they saw, or said it is not
text (an ornament, a rule, a stain). A question closed when enough people agreed; a maintainer's answer closes it
alone. Only these answers are here: not the machines' readings, and not the lines the machines settled alone.

## Files

- \`train.jsonl\`, \`test.jsonl\`: one question per line:
  - \`image\`: the image people were shown (\`images/<split>/<n>.jpg\`): part of one printed line, the doubtful
    word or words boxed in pink;
  - \`text\`: the agreed reading of the boxed part (for \`kind: "line"\`, of the whole line), in the print's spelling;
    \`not_text\`: people agreed the box holds no text (then \`text\` is empty);
  - \`people\`: how many people answered; \`typed\`: whether the reading was typed rather than chosen;
    \`settled_by\`: \`people\`, or \`maintainer\`;
  - \`gaf_by_people: true\` (only where it applies): people chose between ک and گ. They answer by the word that is
    meant, so \`text\` may write گ where the stroke of گ did not print. Decide whether to use these;
  - \`page\`, \`page_label\`, \`part\`, \`line\`: where it is in the book.
- \`test.jsonl\` and \`images/test/\` (${test} questions) are a held-out evaluation set: **evaluation only, do not
  train on it.**

## Limits

The images carry the pink box as drawn for people, and are cut around the doubt, not whole lines. Nothing about
who answered is included. Lines the book keeps out of Khana's training and test data (another language, for
example) are not here.
`;
}

const CC0 = `Creative Commons Zero v1.0 Universal (CC0 1.0) Public Domain Dedication

To the extent possible under law, the contributors to this dataset have waived all copyright and related or
neighbouring rights to it.

The full legal code: https://creativecommons.org/publicdomain/zero/1.0/legalcode
`;
