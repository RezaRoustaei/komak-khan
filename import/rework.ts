// Brings the questions people have already worked on under the current rules (import/rules.ts), in a copy of the
// live database, after import/update.ts has re-planned every line nobody touched:
//
//   node import/rework.ts <book id> --db <copy.sqlite>
//
// update.ts never changes a line someone has answered on. When the rules changed (DECISIONS 78), the owner wanted
// them on those lines too, but without losing anyone's work. So for each open or disputed question on such a line:
//
// - the machines now settle it (spacing, punctuation, ک/گ, Fable and two others in a training part, Khana alone):
//   it is settled with that reading, and the answers people gave stay with it;
// - Fable now counts as one vote (held-out parts): that is set, and the question is decided again with the answers
//   already given (one matching person now settles it);
// - it is still asked: its box is placed again (import/locate.ts), or the whole line shown with the word named by
//   its neighbours; a question nobody has answered also gets the merged choices.
//
// Settled questions are left as they are. Lines whose questions are all settled get their final text. The new
// images go to $KOMAK_DATA/build/<id>/update/images (upload with import/upload.ts <id> --from update). Run it on
// a copy with the bot stopped, check the copy, then put it live with /admin/restore (DEPLOY.md).

import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { dataDir } from '../shared/env.ts';
import { RECOUNT } from '../shared/counts.ts';
import { NOT_TEXT, gafKey } from '../shared/persian.ts';
import { decide, weight, assemble, type Part } from '../bot/src/agreement.ts';
import { loadBook, lineImage, type BookLine } from './book.ts';
import { planLine, type Piece } from './align.ts';
import { rule, type RuleName } from './rules.ts';
import { foldForms, neighbours } from './build.ts';
import { measureInk, lineImage as drawLine } from './box.ts';
import { tessWords, locate, doubtBox, wordGaps, type TessWord } from './locate.ts';

interface LiveTask {
  id: number; ref: string; kind: 'word' | 'line'; word_from: number | null; word_to: number | null; choices: string;
  status: string; image_key: string; answers: number;
}

export async function rework(id: string, dbFile: string) {
  const { book, lines, dir } = loadBook(id);
  const byRef = new Map<string, BookLine>(lines.map(l => [l.line, l]));
  const db = new DatabaseSync(dbFile);
  const outDir = dataDir('build', id, 'update');
  const imgDir = join(outDir, 'images');
  const manifestFile = join(outDir, 'images.json');
  const manifest: Record<string, string> = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : {};
  const rep = { lines: 0, settledByRule: {} as Record<string, number>, fableVote: 0, closedNow: 0, setAside: 0, unmatched: 0, drawn: 0, redrawn: 0, boxed: 0, named: 0, linesDone: 0 };

  // Lines someone has worked on, with their open or disputed questions.
  const worked = db.prepare(`SELECT DISTINCT l.id, l.ref, l.suggested, l.parts, l.rules, l.not_for_khana, pg.split FROM lines l
    JOIN pages pg ON pg.id = l.page_id JOIN tasks t ON t.line_id = l.id
    WHERE pg.project_id = ? AND t.status IN ('open', 'disputed') AND l.id IN (SELECT t2.line_id FROM tasks t2
      WHERE t2.status <> 'open' OR t2.known_answer IS NOT NULL OR EXISTS (SELECT 1 FROM answers a WHERE a.task_id = t2.id))`)
    .all(id) as { id: number; ref: string; suggested: string; parts: string; rules: string | null; not_for_khana: number; split: string }[];

  const votesOf = db.prepare(`SELECT a.answer, u.known_seen, u.known_right FROM answers a JOIN users u ON u.id = a.user_id
    WHERE a.task_id = ?`);
  db.exec('BEGIN');
  try {
    for (const live of worked) {
      const line = byRef.get(live.ref);
      if (!line || !line.image) continue;
      rep.lines++;
      const readings = Object.entries(line.readings).map(([reader, text]) => ({ reader, text: foldForms(text) }));
      const plan = planLine(live.suggested, readings);
      const heldOut = live.split === 'test';
      const rules: Partial<Record<RuleName, number>> = live.rules ? JSON.parse(live.rules) : {};
      const image = lineImage(dir, line)!;
      const ink = await measureInk(image);
      let tw: TessWord[] | null = null, loc: ReturnType<typeof locate> | null = null;
      const tess = () => tw ??= tessWords(join(dir, line.image!), join(dataDir('build', id), 'tess', `${line.line}.tsv`), dataDir('tessdata'));
      const located = () => loc ??= locate(plan.pivot, tess());

      const tasks = db.prepare(`SELECT t.id, t.ref, t.kind, t.word_from, t.word_to, t.choices, t.status, t.image_key,
          (SELECT COUNT(*) FROM answers a WHERE a.task_id = t.id) AS answers
        FROM tasks t WHERE t.line_id = ? AND t.status IN ('open', 'disputed')`).all(live.id) as unknown as LiveTask[];
      for (const t of tasks) {
        // The same piece of the line as the question asks about.
        let piece: Pick<Piece, 'choices' | 'doubt' | 'byReader'> | undefined;
        if (t.kind === 'line') piece = plan.wholeLine;
        else piece = plan.pieces.find(p => p.from === t.word_from && p.to === t.word_to && p.agreed === undefined);
        const choices = JSON.parse(t.choices) as string[];
        // A question in another language (book.json not_for_khana, e.g. the Turkish verse on page 194): people here
        // read Persian, so it is set aside for the owner to settle at the end, as a disputed question is.
        if (live.not_for_khana) {
          if (t.status === 'open') { db.prepare(`UPDATE tasks SET status = 'disputed' WHERE id = ?`).run(t.id); rep.setAside++; }
          continue;
        }
        // The new rules apply only where the question is still the same piece of the line; where the pieces moved
        // (Fable's spacing now joins or splits them), it stays as it was asked, with its box placed again.
        if (!piece?.byReader) rep.unmatched++;
        const r: ReturnType<typeof rule> = piece?.byReader ? rule(piece.choices!, piece.doubt!, piece.byReader, heldOut) : { choices };

        if ('agreed' in r) {
          const result = r.by === 'single' ? NOT_TEXT : r.agreed;
          db.prepare(`UPDATE tasks SET status = 'done', result = ?, settled_by_rule = ? WHERE id = ?`).run(result, r.by, t.id);
          rules[r.by] = (rules[r.by] ?? 0) + 1;
          rep.settledByRule[r.by] = (rep.settledByRule[r.by] ?? 0) + 1;
          continue;
        }
        // Still asked: the new choices only where nobody has answered (answers name the choices they picked).
        const shown = t.answers === 0 ? r.choices : choices;
        let machine: string | null = null;
        if (r.machine) {
          machine = shown.find(c => gafKey(c) === gafKey(r.machine!)) ?? r.machine;
          rep.fableVote++;
        }
        let box: { x0: number; x1: number } | null = null, near: string | null = null;
        if (t.kind === 'word') {
          const placed = doubtBox(plan.pivot, located(), t.word_from!, t.word_to!, ink.height, ink);
          box = placed.sure ? { x0: Math.max(0, placed.x0), x1: Math.min(ink.width - 1, placed.x1) } : null;
          if (!box) near = JSON.stringify(neighbours(plan.pivot, t.word_from!, t.word_to!));
          box ? rep.boxed++ : rep.named++;
        }
        rep.redrawn++;   // its image is drawn in the pass at the end

        const votes = (votesOf.all(t.id) as { answer: string; known_seen: number; known_right: number }[])
          .map(v => ({ answer: v.answer, weight: weight(v.known_seen, v.known_right) }));
        const task = db.prepare('SELECT answers_needed, answers_max FROM tasks WHERE id = ?').get(t.id) as { answers_needed: number; answers_max: number };
        const needed = machine ? 2 : task.answers_needed;
        const outcome = decide(votes, needed, task.answers_max, machine);
        if (t.status === 'open' && outcome.status === 'done') rep.closedNow++;
        db.prepare(`UPDATE tasks SET choices = ?, machine_answer = ?, answers_needed = ?, box_x0 = ?, box_x1 = ?, near = ?,
            tg_file_id = NULL, status = ?, result = ? WHERE id = ?`)
          .run(JSON.stringify(shown), machine, needed, box ? +(box.x0 / ink.width).toFixed(4) : null,
            box ? +(box.x1 / ink.width).toFixed(4) : null, near, outcome.status === 'open' && t.status === 'disputed' ? 'disputed' : outcome.status,
            outcome.status === 'done' ? outcome.result : null, t.id);
      }
      db.prepare('UPDATE lines SET rules = ? WHERE id = ?').run(Object.keys(rules).length ? JSON.stringify(rules) : null, live.id);
      // The line's text, once every question on it is settled.
      const results = db.prepare(`SELECT ref, CASE WHEN status = 'done' THEN result END AS result FROM tasks WHERE line_id = ?`)
        .all(live.id) as { ref: string; result: string | null }[];
      const text = assemble(JSON.parse(live.parts) as Part[], new Map(results.map(x => [x.ref, x.result])));
      if (text !== null) { db.prepare(`UPDATE lines SET final_text = ?, status = 'done' WHERE id = ?`).run(text, live.id); rep.linesDone++; }
    }
    // The same for questions in another language on lines nobody has worked on.
    rep.setAside += Number(db.prepare(`UPDATE tasks SET status = 'disputed' WHERE project_id = ? AND status = 'open'
      AND line_id IN (SELECT id FROM lines WHERE not_for_khana = 1)`).run(id).changes);
    db.exec(RECOUNT);
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }

  // Every question still asked gets the whole-line image with its box (DECISIONS 79), also those the update kept
  // as they were: the images of an earlier build were crops. Drawn from the box in the database, so the image is
  // always the question's own; skipped where the same drawing was already made.
  const open = db.prepare(`SELECT t.ref, t.box_x0, t.box_x1, t.image_key, l.ref AS line FROM tasks t JOIN lines l ON l.id = t.line_id
    JOIN pages pg ON pg.id = l.page_id WHERE pg.project_id = ? AND t.status IN ('open', 'disputed')`).all(id) as
    { ref: string; box_x0: number | null; box_x1: number | null; image_key: string; line: string }[];
  for (const t of open) {
    const line = byRef.get(t.line);
    if (!line?.image) continue;
    const image = lineImage(dir, line)!;
    const rel = t.image_key.slice(t.image_key.indexOf('/') + 1);
    const drawing = createHash('sha1').update(image).update(JSON.stringify(['whole-line', t.box_x0, t.box_x1])).digest('hex').slice(0, 16);
    const file = join(imgDir, rel);
    if (manifest[rel.replace(/\.jpg$/, '')] === drawing && existsSync(file)) continue;
    const ink = await measureInk(image);
    const box = t.box_x0 === null ? undefined : { x0: Math.round(t.box_x0 * ink.width), x1: Math.round(t.box_x1! * ink.width) };
    const tess = tessWords(join(dir, line.image), join(dataDir('build', id), 'tess', `${line.line}.tsv`), dataDir('tessdata'));
    const img = await drawLine(image, ink, box, wordGaps(tess));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file + '.tmp', img); renameSync(file + '.tmp', file);
    manifest[rel.replace(/\.jpg$/, '')] = drawing;
    rep.drawn++;
    if (rep.drawn % 500 === 0) writeFileSync(manifestFile, JSON.stringify(manifest));   // a save point
  }
  db.prepare(`UPDATE tasks SET tg_file_id = NULL WHERE project_id = ? AND status IN ('open', 'disputed')`).run(id);
  db.close();
  writeFileSync(manifestFile, JSON.stringify(manifest));
  return rep;
}

if (import.meta.main) {
  const id = process.argv[2];
  const at = process.argv.indexOf('--db');
  if (!id || at < 0) { console.error('usage: node import/rework.ts <book id> --db <copy.sqlite>'); process.exit(1); }
  console.log(await rework(id, process.argv[at + 1]));
}
