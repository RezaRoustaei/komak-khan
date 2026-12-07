// The bot's database queries. Kept together so what is read and written about people is visible in one file.

import { assemble, decide, weight, type Outcome, type Part, type Vote } from './agreement.ts';
import { cleanTyped } from '../../shared/persian.ts';
import type { Sql } from './sqlite.ts';

export interface Task {
  id: number;
  project_id: string;
  part: string;
  ref: string;
  line_id: number;
  kind: 'word' | 'line';
  word_from: number | null;
  word_to: number | null;
  image_key: string | null;
  tg_file_id: string | null;
  choices: string;            // JSON array
  known_answer: string | null;
  machine_answer: string | null;   // Fable's reading as one vote (import/rules.ts); NULL for most questions
  near: string | null;             // JSON [word before, word after]: shown without a box, named by these (import/locate.ts)
  answers_needed: number;
  answers_max: number;
  status: 'open' | 'done' | 'disputed';
  result: string | null;
}

export interface User {
  id: number;
  known_seen: number;
  known_right: number;
  project_id: string | null;
  daily_count: number | null;
  daily_minute: number | null;
  batch_left: number | null;
  daily_sent_day: number | null;
  awaiting_task: number | null;
  credits_name: string | null;
  writing_to_us: number;
  answers: number;
}

/** Minutes and day number in Tehran time (UTC+3:30; Iran has had no daylight saving since 2022). */
export function tehranNow(now = Date.now()): { day: number; minute: number } {
  const m = Math.floor(now / 60000) + 210;
  return { day: Math.floor(m / 1440), minute: m % 1440 };
}

/** Questions looked at in one go when finding someone's next one. */
const WINDOW = 12;

export class Db {
  private db: Sql;
  constructor(db: Sql) { this.db = db; }

  user(id: number): Promise<User | null> {
    return this.db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<User>();
  }

  /** The user row is created on the first thing worth remembering (a choice, an answer, a setting). */
  async ensureUser(id: number): Promise<User> {
    await this.db.prepare('INSERT OR IGNORE INTO users (id) VALUES (?)').bind(id).run();
    return (await this.user(id))!;
  }

  setProject(userId: number, projectId: string | null) {
    return this.db.prepare('UPDATE users SET project_id = ? WHERE id = ?').bind(projectId, userId).run();
  }

  /** Whether the person's next message goes to the maintainers (/contact). */
  setWriting(userId: number, on: boolean) {
    return on
      ? this.db.prepare('UPDATE users SET writing_to_us = 1, awaiting_task = NULL WHERE id = ?').bind(userId).run()
      : this.db.prepare('UPDATE users SET writing_to_us = 0 WHERE id = ? AND writing_to_us = 1').bind(userId).run();
  }

  setAwaiting(userId: number, taskId: number | null) {
    return this.db.prepare('UPDATE users SET awaiting_task = ? WHERE id = ?').bind(taskId, userId).run();
  }

  setBatch(userId: number, left: number | null) {
    return this.db.prepare('UPDATE users SET batch_left = ? WHERE id = ?').bind(left, userId).run();
  }

  setDailyCount(userId: number, n: number) {
    return this.db.prepare('UPDATE users SET daily_count = ? WHERE id = ?').bind(n, userId).run();
  }

  /** If the chosen time has already passed today, the first batch comes tomorrow. */
  setDailyMinute(userId: number, minute: number) {
    const { day, minute: now } = tehranNow();
    return this.db.prepare('UPDATE users SET daily_minute = ?, daily_sent_day = ? WHERE id = ?')
      .bind(minute, minute <= now ? day : day - 1, userId).run();
  }

  stopDaily(userId: number) {
    return this.db.prepare('UPDATE users SET daily_count = NULL, daily_minute = NULL, batch_left = NULL WHERE id = ?')
      .bind(userId).run();
  }

  setCreditsName(userId: number, name: string | null) {
    return this.db.prepare('UPDATE users SET credits_name = ? WHERE id = ?').bind(name, userId).run();
  }

  async answerCount(userId: number): Promise<number> {
    // Kept on the person's row (migrations/0004): counting their answers here read all of them after every answer.
    const r = await this.db.prepare('SELECT answers AS n FROM users WHERE id = ?').bind(userId).first<{ n: number }>();
    return r?.n ?? 0;
  }

  /** Books people can work on: open, with at least one open part. */
  openProjects() {
    return this.db.prepare(`SELECT id, title_fa FROM projects pr WHERE status = 'open'
        AND EXISTS (SELECT 1 FROM parts WHERE project_id = pr.id AND open = 1) ORDER BY sort, id`)
      .all<{ id: string; title_fa: string }>().then(r => r.results);
  }

  openProject(id: string) {
    return this.db.prepare(`SELECT id, title_fa FROM projects pr WHERE id = ? AND status = 'open'
        AND EXISTS (SELECT 1 FROM parts WHERE project_id = pr.id AND open = 1)`)
      .bind(id).first<{ id: string; title_fa: string }>();
  }

  /** A book's open parts, in reading order. */
  openParts(projectId: string): Promise<string[]> {
    return this.db.prepare('SELECT part FROM parts WHERE project_id = ? AND open = 1 ORDER BY sort')
      .bind(projectId).all<{ part: string }>().then(r => r.results.map(x => x.part));
  }

  /** Opens or closes a part to people. */
  setPartOpen(projectId: string, part: string, open: boolean) {
    return this.db.prepare('UPDATE parts SET open = ? WHERE project_id = ? AND part = ?')
      .bind(open ? 1 : 0, projectId, part).run();
  }

  task(id: number): Promise<Task | null> {
    return this.db.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first<Task>();
  }

  setFileId(taskId: number, fileId: string) {
    return this.db.prepare('UPDATE tasks SET tg_file_id = ? WHERE id = ?').bind(fileId, taskId).run();
  }

  /**
   * The next question for a person in one project, or null. Maintainers get disputed questions first. Others
   * sometimes get a known-answer question (more often while their record is short). Otherwise the earliest open
   * question in the book's open parts, in reading order, preferring ones others have started (those nearest to
   * settled first), so lines and pages finish one by one. Each look walks an index (tasks_pick in the schema).
   */
  async nextTask(user: User, projectId: string, maintainer: boolean, rnd = Math.random()): Promise<Task | null> {
    if (maintainer) {
      const t = await this.unseen(user.id, `t.project_id = ? AND t.status = 'disputed'`, [projectId], 3);
      if (t) return t;
    } else if (rnd < (user.known_seen < 5 ? 0.25 : 0.08)) {
      // A random known-answer question: start from a random id and take the next one the person has not seen.
      const known = `t.project_id = ? AND t.known_answer IS NOT NULL`;
      const t = await this.unseen(user.id, `${known} AND t.id >= (SELECT abs(random()) % (MAX(id) + 1) FROM tasks)`, [projectId])
        ?? await this.unseen(user.id, known, [projectId]);
      if (t) return t;
    }
    // Only open parts, the earliest open part first; in each, questions others have started, then fresh ones.
    for (const part of await this.openParts(projectId)) {
      const pick = `t.project_id = ? AND t.part = ? AND t.status = 'open' AND t.answer_count = ? AND t.known_answer IS NULL`;
      for (const n of [2, 1]) {
        const t = await this.unseen(user.id, `${pick} AND t.answer_count < t.answers_max`, [projectId, part, n]);
        if (t) return t;
      }
      // Fresh ones: only the person's own skips are in the way, so a few more windows.
      const t = await this.unseen(user.id, pick, [projectId, part, 0], 5);
      if (t) return t;
    }
    return null;
  }

  /**
   * The first question in id order matching `where` that the person has not answered or skipped, looking at no
   * more than `windows` windows of WINDOW questions. The walk past what they have already done stays short however
   * much that is (decision 61); if a window is all theirs, the next look (other questions, the next part) goes on.
   */
  private async unseen(userId: number, where: string, args: unknown[], windows = 1): Promise<Task | null> {
    let after = -1;
    for (let w = 0; w < windows; w++) {
      const { results } = await this.db.prepare(`SELECT t.*, EXISTS (SELECT 1 FROM answers a WHERE a.task_id = t.id
          AND a.user_id = ?) AS mine FROM (SELECT * FROM tasks t WHERE ${where} AND t.id > ? ORDER BY t.id LIMIT ${WINDOW}) t`)
        .bind(userId, ...args, after).all<Task & { mine: number }>();
      const t = results.find(r => !r.mine);
      if (t) { const { mine: _, ...task } = t; return task; }
      if (results.length < WINDOW) return null;
      after = results.at(-1)!.id;
    }
    return null;
  }

  /**
   * Records an answer and settles what follows from it: the person's known-answer record, the question's
   * outcome, and the line's final text. Returns false if they had already answered this question.
   */
  async answer(user: User, task: Task, answer: string, typed: boolean, maintainer: boolean): Promise<boolean> {
    const clean = typed ? cleanTyped(answer) : answer;
    const ins = await this.db.prepare(
      `INSERT OR IGNORE INTO answers (task_id, user_id, answer, typed, answered_at) VALUES (?, ?, ?, ?, ?)`,
    ).bind(task.id, user.id, clean, typed ? 1 : 0, Math.floor(Date.now() / 1000)).run();
    if (!ins.meta.changes) return false;
    if (clean === '') return true;   // a skip only keeps the question from coming back
    await this.db.batch([
      this.db.prepare('UPDATE tasks SET answer_count = answer_count + 1 WHERE id = ?').bind(task.id),
      this.db.prepare('UPDATE parts SET answers = answers + 1 WHERE project_id = ? AND part = ?').bind(task.project_id, task.part),
      this.db.prepare('UPDATE users SET answers = answers + 1 WHERE id = ?').bind(user.id),
      // Their first answer in this book makes them one more person in it. The check stops at their first earlier
      // answer in the book, so it reads a row or two, not their whole history.
      this.db.prepare(`UPDATE projects SET people = people + 1 WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM answers a
          JOIN tasks t ON t.id = a.task_id WHERE a.user_id = ?2 AND t.project_id = ?1 AND a.answer <> '' AND a.task_id <> ?3)`)
        .bind(task.project_id, user.id, task.id),
    ]);

    // A known-answer question only scores the person; it is already settled.
    if (task.known_answer !== null && !maintainer) {
      const right = cleanTyped(clean) === cleanTyped(task.known_answer) ? 1 : 0;
      await this.db.prepare('UPDATE users SET known_seen = known_seen + 1, known_right = known_right + ? WHERE id = ?')
        .bind(right, user.id).run();
      return true;
    }

    let outcome: Outcome;
    if (maintainer) {
      // A maintainer's answer settles the question and makes it a known-answer check for everyone else.
      outcome = { status: 'done', result: clean };
      await this.db.prepare('UPDATE tasks SET known_answer = ? WHERE id = ?').bind(clean, task.id).run();
    } else {
      const { results } = await this.db.prepare(
        `SELECT a.answer, u.known_seen, u.known_right FROM answers a JOIN users u ON u.id = a.user_id WHERE a.task_id = ?`,
      ).bind(task.id).all<{ answer: string; known_seen: number; known_right: number }>();
      const votes: Vote[] = results.map(r => ({ answer: r.answer, weight: weight(r.known_seen, r.known_right) }));
      outcome = decide(votes, task.answers_needed, task.answers_max, task.machine_answer);
    }
    if (outcome.status === 'open' || (task.status === 'done' && !maintainer)) return true;
    // The part's count moves with the question's status, judged on the stored status, not on this possibly stale
    // copy, and in one transaction with the change itself.
    await this.db.batch([
      this.db.prepare(`UPDATE parts SET questions_done = questions_done + (?3 = 'done')
          - ((SELECT status FROM tasks WHERE id = ?4) = 'done') WHERE project_id = ?1 AND part = ?2`)
        .bind(task.project_id, task.part, outcome.status, task.id),
      this.db.prepare('UPDATE tasks SET status = ?, result = ? WHERE id = ?')
        .bind(outcome.status, outcome.status === 'done' ? outcome.result : null, task.id),
    ]);
    if (outcome.status === 'done') await this.finishLine(task.line_id);
    return true;
  }

  /**
   * Takes back a person's answer (a misclick), so they can give another: every count it moved goes back, and the
   * question's outcome is worked out again from the answers left, which can reopen it and its line. Returns
   * false if they have no answer to this question. Known-answer scores that others got from a maintainer's
   * answer meanwhile stay as they are.
   */
  async undo(userId: number, task: Task, maintainer: boolean): Promise<boolean> {
    const mine = await this.db.prepare('SELECT answer FROM answers WHERE task_id = ? AND user_id = ?')
      .bind(task.id, userId).first<{ answer: string }>();
    if (!mine) return false;
    await this.db.batch([
      this.db.prepare('DELETE FROM answers WHERE task_id = ? AND user_id = ?').bind(task.id, userId),
      this.db.prepare('INSERT OR IGNORE INTO redo (user_id, task_id) VALUES (?, ?)').bind(userId, task.id),
    ]);
    if (mine.answer === '') return true;   // a skip moved no counts
    await this.db.batch([
      this.db.prepare('UPDATE tasks SET answer_count = answer_count - 1 WHERE id = ?').bind(task.id),
      this.db.prepare('UPDATE parts SET answers = answers - 1 WHERE project_id = ? AND part = ?').bind(task.project_id, task.part),
      this.db.prepare('UPDATE users SET answers = answers - 1 WHERE id = ?').bind(userId),
      // No answer left in this book: one person fewer in it. Stops at their first other answer in the book.
      this.db.prepare(`UPDATE projects SET people = people - 1 WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM answers a
          JOIN tasks t ON t.id = a.task_id WHERE a.user_id = ?2 AND t.project_id = ?1 AND a.answer <> '')`)
        .bind(task.project_id, userId),
    ]);

    if (task.known_answer !== null && !maintainer) {
      const right = cleanTyped(mine.answer) === cleanTyped(task.known_answer) ? 1 : 0;
      await this.db.prepare(`UPDATE users SET known_seen = MAX(0, known_seen - 1), known_right = MAX(0, known_right - ?)
          WHERE id = ?`).bind(right, userId).run();
      return true;
    }
    // A maintainer's answer made the question a known-answer check; taking it back makes it an ordinary one again.
    if (maintainer) await this.db.prepare('UPDATE tasks SET known_answer = NULL WHERE id = ?').bind(task.id).run();
    const { results } = await this.db.prepare(
      `SELECT a.answer, u.known_seen, u.known_right FROM answers a JOIN users u ON u.id = a.user_id WHERE a.task_id = ?`,
    ).bind(task.id).all<{ answer: string; known_seen: number; known_right: number }>();
    const outcome = decide(results.map(r => ({ answer: r.answer, weight: weight(r.known_seen, r.known_right) })),
      task.answers_needed, task.answers_max, task.machine_answer);
    const result = outcome.status === 'done' ? outcome.result : null;
    await this.db.batch([
      this.db.prepare(`UPDATE parts SET questions_done = questions_done + (?3 = 'done')
          - ((SELECT status FROM tasks WHERE id = ?4) = 'done') WHERE project_id = ?1 AND part = ?2`)
        .bind(task.project_id, task.part, outcome.status, task.id),
      this.db.prepare('UPDATE tasks SET status = ?, result = ? WHERE id = ?').bind(outcome.status, result, task.id),
    ]);
    if (outcome.status === 'done') await this.finishLine(task.line_id);
    else {
      // The line is no longer settled: it loses its final text and leaves the part's count of finished lines.
      await this.db.batch([
        this.db.prepare(`UPDATE parts SET lines_done = lines_done - 1
            WHERE (project_id, part) = (SELECT p.project_id, COALESCE(p.part, '') FROM lines l JOIN pages p ON p.id = l.page_id WHERE l.id = ?1)
              AND (SELECT status FROM lines WHERE id = ?1) = 'done'`).bind(task.line_id),
        this.db.prepare(`UPDATE lines SET final_text = NULL, status = 'open' WHERE id = ? AND status = 'done'`).bind(task.line_id),
      ]);
    }
    return true;
  }

  /** Whether this answer replaces one taken back (and forgets that it was). */
  async takeRedo(userId: number, taskId: number): Promise<boolean> {
    const r = await this.db.prepare('DELETE FROM redo WHERE user_id = ? AND task_id = ?').bind(userId, taskId).run();
    return r.meta.changes > 0;
  }

  /** Writes the line's final text if every question on it is settled. */
  async finishLine(lineId: number): Promise<void> {
    const line = await this.db.prepare('SELECT parts FROM lines WHERE id = ?').bind(lineId).first<{ parts: string }>();
    if (!line) return;
    const { results } = await this.db.prepare(
      `SELECT ref, CASE WHEN status = 'done' THEN result END AS result FROM tasks WHERE line_id = ?`,
    ).bind(lineId).all<{ ref: string; result: string | null }>();
    const text = assemble(JSON.parse(line.parts) as Part[], new Map(results.map(r => [r.ref, r.result])));
    if (text !== null) {
      await this.db.batch([
        this.db.prepare(`UPDATE parts SET lines_done = lines_done + 1
            WHERE (project_id, part) = (SELECT p.project_id, COALESCE(p.part, '') FROM lines l JOIN pages p ON p.id = l.page_id WHERE l.id = ?1)
              AND (SELECT status FROM lines WHERE id = ?1) <> 'done'`).bind(lineId),
        this.db.prepare(`UPDATE lines SET final_text = ?, status = 'done' WHERE id = ?`).bind(text, lineId),
      ]);
    }
  }

  /** People whose /daily batch is due and not yet sent today, a few at a time (see daily.ts). */
  dueForDaily(limit: number) {
    const { day, minute } = tehranNow();
    return this.db.prepare(`SELECT * FROM users WHERE daily_count IS NOT NULL AND daily_minute IS NOT NULL
        AND daily_minute <= ? AND (daily_sent_day IS NULL OR daily_sent_day < ?) ORDER BY daily_minute LIMIT ?`)
      .bind(minute, day, limit).all<User>().then(r => ({ users: r.results, day }));
  }

  markDailySent(userId: number, day: number, batch: number) {
    return this.db.prepare('UPDATE users SET daily_sent_day = ?, batch_left = ? WHERE id = ?')
      .bind(day, batch, userId).run();
  }

  /**
   * Public numbers per open book and per open part, from the parts' stored counts (see migrations/0002). A book's
   * totals cover the whole book, closed parts too; each open part has its own.
   */
  async progress() {
    const { results: books } = await this.db.prepare(`SELECT pr.id, pr.title_fa, pr.title_en, pr.about_fa, pr.rights_note, pr.takedown_contact,
        SUM(pt.lines) AS lines, SUM(pt.lines_done) AS lines_done, SUM(pt.questions) AS questions,
        SUM(pt.questions_done) AS questions_done, SUM(pt.answers) AS answers, pr.people AS people
      FROM projects pr JOIN parts pt ON pt.project_id = pr.id WHERE pr.status = 'open'
      GROUP BY pr.id HAVING MAX(pt.open) = 1 ORDER BY pr.sort, pr.id`).all<Record<string, any>>();
    for (const b of books) b.parts = await this.partsProgress(b.id);
    return books;
  }

  /** Progress of each open part of a book: lines done of lines, questions settled of questions. */
  async partsProgress(projectId: string) {
    const { results } = await this.db.prepare(`SELECT part, label_fa, lines, lines_done, questions, questions_done
        FROM parts WHERE project_id = ? AND open = 1 ORDER BY sort`).bind(projectId)
      .all<{ part: string; label_fa: string; lines: number; lines_done: number; questions: number; questions_done: number }>();
    return results;
  }

  /** Names people chose to give for the credits, most answers first. Never their ids. */
  async credits(): Promise<string[]> {
    // scan ok: walks only the index of people who gave a name (users_credits), and at most 1,000 of them.
    const { results } = await this.db.prepare(`/* scan ok: users_credits */ SELECT u.credits_name AS name FROM users u
        WHERE u.credits_name IS NOT NULL
        ORDER BY u.answers DESC LIMIT 1000`)
      .all<{ name: string }>();
    return results.map(r => r.name);
  }
}
