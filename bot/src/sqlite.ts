// The database: SQLite in one file on the server's disk, behind the small part of D1's interface the bot was written
// against (prepare, bind, first, all, run, and batch as one transaction), so the queries and their callers did not
// change when the bot moved off Cloudflare (decision 63).
//
// It also keeps the bot from reading a lot for a little (decisions 60, 61). The first time each query runs, its plan
// is checked: a full scan of a big table, a count or sum over one, or a sort of one is logged as BAD PLAN, and the
// simulation fails on that line. A query that must do one of these (an admin recount, the credits list, which walks
// an index of named people) says so with a `/* scan ok: <why> */` comment. Any query slower than SLOW_MS is logged.

import { DatabaseSync, type StatementSync } from 'node:sqlite';

export interface Meta { changes: number; last_row_id: number; duration: number }
export interface Result<T = Record<string, unknown>> { results: T[]; meta: Meta }

export interface Statement {
  bind(...values: unknown[]): Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<Result<T>>;
  run(): Promise<Result>;
}

export interface Sql {
  prepare(query: string): Statement;
  /** Runs the statements in one transaction: all of them happen or none. */
  batch(statements: Statement[]): Promise<Result[]>;
}

/** Tables that grow with the books and the people. The rest (projects, parts, site_cache) have a row per part. */
const BIG = new Set(['users', 'answers', 'tasks', 'lines', 'pages']);
const SLOW_MS = 50;

type Value = null | number | bigint | string | Uint8Array;
const value = (v: unknown): Value =>
  v === undefined || v === null ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v as Value;

class Stmt implements Statement {
  readonly db: Database; readonly sql: string; readonly args: Value[];
  constructor(db: Database, sql: string, args: Value[] = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...values: unknown[]): Statement { return new Stmt(this.db, this.sql, values.map(value)); }
  async first<T>(): Promise<T | null> { return (this.db.exec(this, 'get').results[0] as T) ?? null; }
  async all<T>(): Promise<Result<T>> { return this.db.exec(this, 'all') as Result<T>; }
  async run(): Promise<Result> { return this.db.exec(this, 'run'); }
}

export class Database implements Sql {
  readonly raw: DatabaseSync;
  private cache = new Map<string, { st: StatementSync; order: number[] | null }>();

  constructor(file: string, opts: { readOnly?: boolean } = {}) {
    this.raw = new DatabaseSync(file, { readOnly: opts.readOnly ?? false });
    // WAL: readers (an export, a backup) never wait for the bot, and a crash never leaves half a write.
    if (!opts.readOnly) this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    this.raw.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  }

  prepare(query: string): Statement { return new Stmt(this, query); }

  async batch(statements: Statement[]): Promise<Result[]> {
    this.raw.exec('BEGIN');
    try {
      const out = statements.map(s => this.exec(s as Stmt, 'auto'));
      this.raw.exec('COMMIT');
      return out;
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    }
  }

  /** Runs a whole SQL file (a migration, an import). */
  script(sql: string): void { this.raw.exec(sql); }

  close(): void { this.raw.close(); }

  exec(s: Stmt, how: 'get' | 'all' | 'run' | 'auto'): Result {
    const { st, order } = this.statement(s.sql);
    const args = order ? order.map(i => s.args[i] ?? null) : s.args;
    const t0 = performance.now();
    let results: Record<string, unknown>[] = [], changes = 0, last = 0;
    try {
    if (how === 'run' || (how === 'auto' && st.columns().length === 0)) {
      const r = st.run(...args);
      changes = Number(r.changes); last = Number(r.lastInsertRowid);
    } else if (how === 'get') {
      const row = st.get(...args);
      if (row) results = [row as Record<string, unknown>];
    } else {
      results = st.all(...args) as Record<string, unknown>[];
    }
    } catch (err) {
      throw new Error(`${(err as Error).message} in: ${short(s.sql)} [${s.args.length} values]`);
    }
    const duration = performance.now() - t0;
    if (duration > SLOW_MS) console.warn(`SLOW QUERY ${duration.toFixed(0)} ms: ${short(s.sql)}`);
    return { results, meta: { changes, last_row_id: last, duration } };
  }

  private statement(sql: string): { st: StatementSync; order: number[] | null } {
    let st = this.cache.get(sql);
    if (!st) {
      const n = numbered(sql);
      st = { st: this.raw.prepare(n?.sql ?? sql), order: n?.order ?? null };
      this.cache.set(sql, st);
      const bad = badPlan(this.raw, sql);
      if (bad) console.warn(`BAD PLAN (${bad}): ${short(sql)}`);
    }
    return st;
  }
}

/**
 * node:sqlite binds plain `?` by position but takes `?1`, `?2` for named parameters, which D1 bound by number. So a
 * query with numbered ones is rewritten once to plain `?`s, with a map saying which value goes in each place.
 */
function numbered(sql: string): { sql: string; order: number[] } | null {
  if (!/\?\d/.test(sql)) return null;
  let out = '', next = 1, quote = '';
  const order: number[] = [];
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) { out += ch; if (ch === quote) quote = ''; continue; }
    if (ch === "'" || ch === '"') { quote = ch; out += ch; continue; }
    if (ch === '?') {
      const m = /^\d+/.exec(sql.slice(i + 1));
      const n = m ? Number(m[0]) : next;
      order.push(n - 1);
      next = Math.max(next, n + 1);
      out += '?';
      if (m) i += m[0].length;
      continue;
    }
    out += ch;
  }
  return { sql: out, order };
}

const short = (sql: string) => sql.replace(/\s+/g, ' ').trim().slice(0, 200);

/** Why a query's plan reads more than it should, or null. Exported for the tests. */
export function badPlan(db: DatabaseSync, sql: string): string | null {
  if (/\/\*\s*scan ok\b/i.test(sql) || !/^\s*(WITH|SELECT|UPDATE|DELETE|INSERT)/i.test(sql)) return null;
  let plan: string[];
  try {
    plan = (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map(r => r.detail);
  } catch { return null; }
  // Names in the plan are aliases; map each back to its table. Subqueries the plan runs as co-routines are bounded
  // by their own LIMIT and scanned in memory.
  const table = new Map<string, string>();
  for (const m of sql.matchAll(/\b(?:FROM|JOIN|UPDATE|INTO)\s+(\w+)(?:\s+(?:AS\s+)?(\w+))?/gi)) {
    table.set(m[1].toLowerCase(), m[1].toLowerCase());
    if (m[2] && !/^(WHERE|SET|ON|JOIN|LEFT|INNER|ORDER|GROUP|LIMIT|VALUES|SELECT|USING)$/i.test(m[2])) table.set(m[2].toLowerCase(), m[1].toLowerCase());
  }
  const coroutines = new Set(plan.flatMap(d => /^(?:CO-ROUTINE|MATERIALIZE) (\w+)/.exec(d)?.[1]?.toLowerCase() ?? []));
  const big = (name: string) => BIG.has(table.get(name.toLowerCase()) ?? name.toLowerCase());
  const touched = plan.flatMap(d => /^(?:SCAN|SEARCH) (\w+)/.exec(d)?.[1] ?? []).filter(n => !coroutines.has(n.toLowerCase()));
  for (const d of plan) {
    const scan = /^SCAN (\w+)/.exec(d);
    if (scan && !coroutines.has(scan[1].toLowerCase()) && big(scan[1])) return `reads all of ${table.get(scan[1].toLowerCase()) ?? scan[1]}`;
  }
  if (touched.some(big)) {
    if (/\b(COUNT|SUM|AVG|TOTAL)\s*\(|\bGROUP BY\b/i.test(sql)) return 'counts rows of a big table';
    if (plan.some(d => /USE TEMP B-TREE FOR ORDER BY/.test(d))) return 'sorts rows of a big table';
  }
  return null;
}
