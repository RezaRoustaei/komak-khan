// The schema, from bot/migrations/, applied in order at start-up.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Database } from './sqlite.ts';

/**
 * Applies the migrations not yet applied, each in its own transaction. They are recorded in d1_migrations, the same
 * table wrangler kept on D1, so a database brought over from D1 carries its history with it.
 */
export function migrate(db: Database, dir: string): string[] {
  db.script(`CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE,
    applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  const done = new Set((db.raw.prepare('SELECT name FROM d1_migrations').all() as { name: string }[]).map(r => r.name));
  const applied: string[] = [];
  for (const name of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    if (done.has(name)) continue;
    db.script('BEGIN');
    try {
      db.script(readFileSync(join(dir, name), 'utf8'));
      db.raw.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(name);
      db.script('COMMIT');
    } catch (err) {
      db.script('ROLLBACK');
      throw new Error(`migration ${name}: ${(err as Error).message}`);
    }
    applied.push(name);
  }
  return applied;
}
