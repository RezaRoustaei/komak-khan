// SQL against the live bot's database, through its admin routes (KOMAK_BOT_URL and ADMIN_SECRET from .env).
//
//   node tools/sql.ts "SELECT status, COUNT(*) FROM tasks GROUP BY status"     reads: prints the rows
//   node tools/sql.ts "UPDATE projects SET status = 'open' WHERE id = 'x'"     changes: one transaction
//   node tools/sql.ts --file "$KOMAK_DATA/build/sur-esrafil/import.sql"         a whole file (a book's import)
//
// Reads go through a read-only connection, so a SELECT can never change anything by mistake.

import { readFileSync } from 'node:fs';
import { env } from '../shared/env.ts';

const args = process.argv.slice(2);
const sql = args[0] === '--file' ? readFileSync(args[1], 'utf8') : args.join(' ');
if (!sql.trim()) { console.error('usage: node tools/sql.ts "<sql>" | --file <file.sql>'); process.exit(1); }
const read = /^\s*(SELECT|WITH|PRAGMA|EXPLAIN)\b/i.test(sql) && args[0] !== '--file';
const base = env('KOMAK_BOT_URL').replace(/\/$/, '');
const res = await fetch(`${base}/admin/${read ? 'query' : 'sql'}`, {
  method: 'POST', headers: { 'x-admin-secret': env('ADMIN_SECRET') }, body: sql,
});
const text = await res.text();
if (!res.ok) { console.error(`${res.status}: ${text}`); process.exit(1); }
if (read) console.table(JSON.parse(text)); else console.log(text);
