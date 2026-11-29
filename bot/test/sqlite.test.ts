// The database layer: D1-style numbered parameters, transactions, and the plan check that keeps queries from reading
// more than they need.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Database, badPlan } from '../src/sqlite.ts';
import { migrate } from '../src/migrate.ts';

const fresh = () => {
  const db = new Database(':memory:');
  migrate(db, join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'));
  return db;
};

test('numbered parameters bind as D1 bound them, repeated or not', async () => {
  const db = fresh();
  await db.prepare('INSERT INTO users (id, answers) VALUES (?1, ?2)').bind(7, 3).run();
  const r = await db.prepare(`SELECT ?2 AS b, ?1 AS a, ?1 + answers AS c, 'what?1' AS s FROM users WHERE id = ?1`).bind(7, 'x').first<any>();
  assert.deepEqual({ ...r }, { b: 'x', a: 7, c: 10, s: 'what?1' });
  assert.equal((await db.prepare('SELECT ? AS a, ? AS b').bind(1, true).first<any>()).b, 1);
});

test('a batch is all or nothing', async () => {
  const db = fresh();
  await assert.rejects(db.batch([
    db.prepare('INSERT INTO users (id) VALUES (?)').bind(1),
    db.prepare('INSERT INTO users (id) VALUES (?)').bind(1),
  ]));
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM users').first<any>()).n, 0);
});

test('the plan check catches reading a lot for a little', () => {
  const { raw } = fresh();
  // What went wrong on D1 on 2026-11-29, and its kind:
  assert.match(badPlan(raw, `SELECT COUNT(*) n FROM answers a WHERE a.user_id = ? AND a.answer <> ''`) ?? '', /counts/);
  assert.match(badPlan(raw, `SELECT t.* FROM tasks t WHERE t.status = 'disputed' AND t.answer_count > 2`) ?? '', /reads all of tasks/);
  assert.match(badPlan(raw, `SELECT * FROM answers ORDER BY answered_at DESC LIMIT 5`) ?? '', /reads all of answers|sorts/);
  assert.match(badPlan(raw, `UPDATE users SET answers = (SELECT COUNT(*) FROM answers a WHERE a.user_id = users.id)`) ?? '', /users|counts/);
  // What the bot does instead:
  assert.equal(badPlan(raw, 'SELECT answers AS n FROM users WHERE id = ?'), null);
  assert.equal(badPlan(raw, `SELECT t.*, EXISTS (SELECT 1 FROM answers a WHERE a.task_id = t.id AND a.user_id = ?) AS mine
      FROM (SELECT * FROM tasks t WHERE t.project_id = ? AND t.part = ? AND t.status = 'open' AND t.answer_count = ?
      AND t.known_answer IS NULL AND t.id > ? ORDER BY t.id LIMIT 12) t`), null);
  assert.equal(badPlan(raw, `SELECT abs(random()) % (MAX(id) + 1) FROM tasks`), null);
  assert.equal(badPlan(raw, `SELECT SUM(pt.answers) FROM parts pt WHERE pt.project_id = ?`), null);   // a row per part
  // And a query that must read everything says so:
  assert.equal(badPlan(raw, `/* scan ok: recount */ UPDATE users SET answers = (SELECT COUNT(*) FROM answers a WHERE a.user_id = users.id)`), null);
});
