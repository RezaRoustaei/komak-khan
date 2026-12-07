// Brings a book that is already live up to date with its book folder (a new reader, new suggested texts) without
// touching anything people have worked on:
//
//   node import/update.ts <book id> --db <copy.sqlite>          plan: writes update.sql, images and a report
//   node import/update.ts <book id> --db <copy.sqlite> --try    then applies it to a copy of that copy and checks it
//
// <copy.sqlite> is a recent copy of the live database (GET /admin/backup). The output goes to
// $KOMAK_DATA/build/<id>/update/: update.sql (load with tools/sql.ts --file), images/ and images.json (upload with
// import/upload.ts <id> --from update), report.txt.
//
// What it changes, line by line:
// - every line: the machine readings (a reader added or changed) and the agreement level, which are only a record;
// - a line nobody has worked on whose questions come out differently: its suggested text, parts, final text and
//   status, and its questions, which are deleted and made again (new ids, so they come after the part's other
//   open questions);
// - a line someone has worked on is left as it is: any answer or skip on any of its questions, a question someone
//   is typing an answer to or took an answer back from, a maintainer's known answer, or a question already settled.
// update.sql checks that again when it is loaded, so a line answered after the copy was taken is left alone too.

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync, copyFileSync, existsSync, readFileSync, rmSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from '../shared/env.ts';
import { RECOUNT } from '../shared/counts.ts';
import { loadBook } from './book.ts';
import { planLines, writeImage, q, lineIdSql, notForKhanaSql, rulesJson, taskColumns, taskValues, type PlannedLine, type PlannedTask } from './build.ts';

interface LiveLine {
  id: number; ref: string; level: string; suggested: string; parts: string; final_text: string | null; status: string;
  width: number | null; height: number | null;
}
interface LiveTask {
  id: number; ref: string; line_id: number; kind: string; doubt: string; word_from: number | null; word_to: number | null;
  box_x0: number | null; box_x1: number | null; image_key: string; choices: string; answers_needed: number; answers_max: number;
  status: string; known_answer: string | null; touched: number;
}

/**
 * What a question is, for deciding whether a re-plan changed it. Choices are compared as a set: the same choices
 * shuffled into another order are the same question, and keeping it keeps its place and its cached photo.
 */
const taskKey = (t: Pick<LiveTask, 'ref' | 'kind' | 'doubt' | 'word_from' | 'word_to' | 'box_x0' | 'box_x1' | 'choices' | 'answers_needed' | 'answers_max'>) =>
  JSON.stringify([t.ref, t.kind, t.doubt, t.word_from, t.word_to, t.box_x0 === null ? null : t.box_x0.toFixed(4),
    t.box_x1 === null ? null : t.box_x1.toFixed(4), [...JSON.parse(t.choices) as string[]].sort(), t.answers_needed, t.answers_max]);
const plannedKey = (t: PlannedTask) => taskKey({ ...t, choices: JSON.stringify(t.choices) });

// A line counts as worked on when any of its questions has an answer (or a skip), is waiting for someone's typed
// answer, was taken back for a redo, has a maintainer's known answer, or is no longer open. Used both on the copy
// and, again, inside update.sql against the live data.
const WORKED_ON = (taskAlias: string) => `(${taskAlias}.status <> 'open' OR ${taskAlias}.known_answer IS NOT NULL
  OR EXISTS (SELECT 1 FROM answers a WHERE a.task_id = ${taskAlias}.id)
  OR EXISTS (SELECT 1 FROM users u WHERE u.awaiting_task = ${taskAlias}.id)
  OR EXISTS (SELECT 1 FROM redo r WHERE r.task_id = ${taskAlias}.id))`;

export interface UpdateReport {
  lines: number; workedOn: number; workedOnWouldChange: number; replanned: number; levelOnly: number;
  readingsWritten: number; tasksDeleted: number; tasksAdded: number; tasksUnchanged: number;
  statusMoves: Record<string, number>; replannedOpenParts: number; byDoubtAdded: Record<string, number>;
  byDoubtDeleted: Record<string, number>;
}

export async function planUpdate(id: string, dbFile: string, outDir: string): Promise<UpdateReport> {
  const { book, lines, dir, problems } = loadBook(id);
  if (problems.length) throw new Error(`book "${id}" is not ready:\n  - ${problems.join('\n  - ')}`);
  const db = new DatabaseSync(dbFile, { readOnly: true });
  const liveLines = new Map<string, LiveLine>();
  for (const l of db.prepare(`SELECT l.id, l.ref, l.level, l.suggested, l.parts, l.final_text, l.status, l.width, l.height
      FROM lines l JOIN pages p ON p.id = l.page_id WHERE p.project_id = ?`).all(id) as unknown as LiveLine[]) liveLines.set(l.ref, l);
  const readings = new Map<number, Map<string, string>>();
  for (const r of db.prepare(`SELECT r.line_id, r.reader, r.text FROM readings r JOIN lines l ON l.id = r.line_id
      JOIN pages p ON p.id = l.page_id WHERE p.project_id = ?`).all(id) as { line_id: number; reader: string; text: string }[]) {
    if (!readings.has(r.line_id)) readings.set(r.line_id, new Map());
    readings.get(r.line_id)!.set(r.reader, r.text);
  }
  const tasksByLine = new Map<number, LiveTask[]>();
  for (const t of db.prepare(`SELECT t.*, ${WORKED_ON('t')} AS touched FROM tasks t WHERE t.project_id = ?`).all(id) as unknown as LiveTask[]) {
    if (!tasksByLine.has(t.line_id)) tasksByLine.set(t.line_id, []);
    tasksByLine.get(t.line_id)!.push(t);
  }
  const openParts = new Set((db.prepare(`SELECT part FROM parts WHERE project_id = ? AND open = 1`).all(id) as { part: string }[]).map(p => p.part));
  db.close();

  const imgDir = join(outDir, 'images');
  mkdirSync(imgDir, { recursive: true });
  const manifestFile = join(outDir, 'images.json');
  const manifest: Record<string, string> = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : {};

  const rep: UpdateReport = { lines: 0, workedOn: 0, workedOnWouldChange: 0, replanned: 0, levelOnly: 0, readingsWritten: 0,
    tasksDeleted: 0, tasksAdded: 0, tasksUnchanged: 0, statusMoves: {}, replannedOpenParts: 0, byDoubtAdded: {}, byDoubtDeleted: {} };
  const replan: PlannedLine[] = [];
  const sqlReadings: string[] = [], sqlLevels: string[] = [];
  const lineId = (ref: string) => lineIdSql(id, ref);

  for await (const pl of planLines(id, book, lines, dir)) {
    const live = liveLines.get(pl.line.line);
    if (!live) throw new Error(`line ${pl.line.line} is in the book folder but not in the database: import it first`);
    rep.lines++;
    const have = readings.get(live.id) ?? new Map();
    for (const [reader, text] of Object.entries(pl.line.readings)) {
      if (have.get(reader) === text) continue;
      sqlReadings.push(`INSERT INTO readings (line_id, reader, text) VALUES (${live.id}, ${q(reader)}, ${q(text)}) ON CONFLICT (line_id, reader) DO UPDATE SET text = excluded.text;`);
      rep.readingsWritten++;
    }
    const old = tasksByLine.get(live.id) ?? [];
    const same = live.suggested === pl.line.suggested && live.parts === JSON.stringify(pl.parts) &&
      live.status === pl.status && live.final_text === pl.finalText &&
      JSON.stringify(old.map(taskKey).sort()) === JSON.stringify(pl.tasks.map(plannedKey).sort());
    const workedOn = old.some(t => t.touched) || (live.status === 'done' && old.length > 0);
    if (workedOn) rep.workedOn++;
    if (same || workedOn) {
      if (workedOn && !same) rep.workedOnWouldChange++;
      if (same) rep.tasksUnchanged += old.length;
      if (live.level !== pl.level) { sqlLevels.push(`UPDATE lines SET level = ${q(pl.level)} WHERE id = ${live.id};`); rep.levelOnly++; }
      continue;
    }
    replan.push(pl);
    rep.replanned++;
    if (openParts.has(pl.line.part ?? '')) rep.replannedOpenParts++;
    const move = `${live.status}→${pl.status}`;
    rep.statusMoves[move] = (rep.statusMoves[move] ?? 0) + 1;
    rep.tasksDeleted += old.length;
    rep.tasksAdded += pl.tasks.length;
    for (const t of old) rep.byDoubtDeleted[t.doubt] = (rep.byDoubtDeleted[t.doubt] ?? 0) + 1;
    for (const t of pl.tasks) {
      rep.byDoubtAdded[t.doubt] = (rep.byDoubtAdded[t.doubt] ?? 0) + 1;
      await writeImage(imgDir, manifest, t);
    }
    if (rep.replanned % 500 === 0) writeFileSync(manifestFile, JSON.stringify(manifest));   // a save point
  }
  writeFileSync(manifestFile, JSON.stringify(manifest));

  // The re-planned lines go through a list that drops any line worked on since the copy was taken, so loading this
  // late never deletes a question someone has answered or is answering.
  const sql: string[] = [
    `-- Update for book ${id} from its book folder. Generated by import/update.ts from a copy of the live database.`,
    `CREATE TEMP TABLE replan (line_id INTEGER PRIMARY KEY);`,
  ];
  for (const pl of replan) sql.push(`INSERT INTO replan (line_id) SELECT ${lineId(pl.line.line)};`);
  sql.push(`/* scan ok: update */ DELETE FROM replan WHERE line_id IN (SELECT t.line_id FROM tasks t WHERE t.line_id IN (SELECT line_id FROM replan) AND ${WORKED_ON('t')});`);
  sql.push(`DELETE FROM replan WHERE line_id IN (SELECT id FROM lines WHERE status = 'done' AND id IN (SELECT line_id FROM tasks));`);
  sql.push(`DELETE FROM tasks WHERE line_id IN (SELECT line_id FROM replan);`);
  for (const pl of replan) {
    const lid = lineId(pl.line.line);
    sql.push(`UPDATE lines SET level = ${q(pl.level)}, suggested = ${q(pl.line.suggested)}, parts = ${q(JSON.stringify(pl.parts))}, final_text = ${q(pl.finalText)}, status = ${q(pl.status)}, width = ${q(pl.width)}, height = ${q(pl.height)}, rules = ${q(rulesJson(pl.rules))} WHERE id = ${lid} AND id IN (SELECT line_id FROM replan);`);
    for (const t of pl.tasks) {
      sql.push(`INSERT INTO tasks ${taskColumns} SELECT * FROM (VALUES ${taskValues(t, pl.line.part ?? '', lid)}) WHERE ${lid} IN (SELECT line_id FROM replan);`);
    }
  }
  sql.push(...sqlReadings, ...sqlLevels);
  sql.push(`DROP TABLE replan;`);
  sql.push(notForKhanaSql(id, book.not_for_khana));
  sql.push(RECOUNT + ';');
  writeFileSync(join(outDir, 'update.sql.tmp'), sql.join('\n') + '\n');
  renameSync(join(outDir, 'update.sql.tmp'), join(outDir, 'update.sql'));
  return rep;
}

/** Numbers that should come out the same, or move as planned, when update.sql is applied. */
function snapshot(dbFile: string, id: string) {
  const db = new DatabaseSync(dbFile, { readOnly: true });
  const one = (sql: string, ...a: (string | number)[]) => Object.values(db.prepare(sql).get(...a) as object)[0] as number;
  const s = {
    tasks: one(`SELECT COUNT(*) FROM tasks WHERE project_id = ?`, id),
    tasksOpen: one(`SELECT COUNT(*) FROM tasks WHERE project_id = ? AND status = 'open'`, id),
    tasksOpenInOpenParts: one(`SELECT COUNT(*) FROM tasks t JOIN parts p ON p.project_id = t.project_id AND p.part = t.part
        WHERE t.project_id = ? AND t.status = 'open' AND p.open = 1`, id),
    linesDone: one(`SELECT COUNT(*) FROM lines l JOIN pages p ON p.id = l.page_id WHERE p.project_id = ? AND l.status = 'done'`, id),
    answers: one(`SELECT COUNT(*) FROM answers`),
    readings: one(`SELECT COUNT(*) FROM readings`),
    fable: one(`SELECT COUNT(*) FROM readings WHERE reader = 'fable'`),
    partsQuestions: one(`SELECT SUM(questions) FROM parts WHERE project_id = ?`, id),
    partsLinesDone: one(`SELECT SUM(lines_done) FROM parts WHERE project_id = ?`, id),
    // Every answered question, exactly as it was: this must not change at all.
    answeredTasks: JSON.stringify(db.prepare(`SELECT t.* FROM tasks t WHERE t.id IN (SELECT task_id FROM answers) ORDER BY t.id`).all()),
    answerRows: JSON.stringify(db.prepare(`SELECT * FROM answers ORDER BY task_id, user_id`).all()),
    orphanAnswers: one(`SELECT COUNT(*) FROM answers WHERE task_id NOT IN (SELECT id FROM tasks)`),
    orphanAwaiting: one(`SELECT COUNT(*) FROM users WHERE awaiting_task IS NOT NULL AND awaiting_task NOT IN (SELECT id FROM tasks)`),
    fkProblems: (db.prepare('PRAGMA foreign_key_check').all() as unknown[]).length,
  };
  db.close();
  return s;
}

if (import.meta.main) {
  const id = process.argv[2];
  const dbAt = process.argv.indexOf('--db');
  const dbFile = dbAt > 0 ? process.argv[dbAt + 1] : '';
  if (!id || !dbFile) { console.error('usage: node import/update.ts <book id> --db <copy.sqlite> [--try]'); process.exit(1); }
  const outDir = dataDir('build', id, 'update');
  mkdirSync(outDir, { recursive: true });
  const rep = await planUpdate(id, dbFile, outDir);
  const lines = [`update for ${id} from ${dbFile}`, JSON.stringify(rep, null, 2)];
  if (process.argv.includes('--try')) {
    const trial = dbFile.replace(/\.sqlite$/, '') + '.after-update.sqlite';
    for (const f of [trial, `${trial}-wal`, `${trial}-shm`]) rmSync(f, { force: true });
    copyFileSync(dbFile, trial);
    const before = snapshot(trial, id);
    const db = new DatabaseSync(trial);
    db.exec('PRAGMA foreign_keys = ON');
    db.exec('BEGIN');
    try { db.exec(readFileSync(join(outDir, 'update.sql'), 'utf8')); db.exec('COMMIT'); }
    catch (err) { db.exec('ROLLBACK'); throw err; }
    db.close();
    const after = snapshot(trial, id);
    const { answeredTasks: a0, answerRows: r0, ...b } = before;
    const { answeredTasks: a1, answerRows: r1, ...c } = after;
    lines.push(`trial on ${trial}`, 'before: ' + JSON.stringify(b), 'after:  ' + JSON.stringify(c),
      `answered questions unchanged: ${a0 === a1}`, `answers unchanged: ${r0 === r1}`);
  }
  writeFileSync(join(outDir, 'report.txt'), lines.join('\n') + '\n');
  console.log(lines.join('\n'));
}
