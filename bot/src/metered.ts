// Counts the rows each request reads from D1, so a query whose cost grows with the data shows up at once (a warning
// in the Worker's logs, a failure in the simulation) instead of quietly using up the free plan's daily allowance, as
// happened on 2026-11-29 (decision 61).

export interface Tally { rows: number; written: number; queries: number; worst?: { rows: number; sql: string } }

/**
 * Rows one request may read. Each answer reads a few dozen; anything near this is a query that counts or scans. The
 * site's numbers, worked out at most every ten minutes, may read more: up to 1,000 credits names and the parts.
 */
export const READ_BUDGET = 200;
const BUDGETS: Record<string, number> = { '/api/progress': 1500 };
/** Rows one request may write (the free plan allows 100,000 a day). An answer writes about ten, a settled line fifteen. */
export const WRITE_BUDGET = 40;

export function metered(db: D1Database, tally: Tally): D1Database {
  const raw = new WeakMap<object, D1PreparedStatement>();
  const sqlOf = new WeakMap<object, string>();
  const add = (meta: { rows_read?: number; rows_written?: number } | undefined, sql = '') => {
    const n = meta?.rows_read ?? 0;
    tally.rows += n; tally.written += meta?.rows_written ?? 0; tally.queries++;
    if (n > (tally.worst?.rows ?? 0)) tally.worst = { rows: n, sql: sql.replace(/\s+/g, ' ').slice(0, 160) };
  };

  const wrap = (s: D1PreparedStatement, sql: string): D1PreparedStatement => {
    const p = new Proxy(s, {
      get(t, k) {
        if (k === 'bind') return (...args: unknown[]) => wrap(t.bind(...args), sql);
        if (k === 'all' || k === 'run') return async () => { const r = await t[k](); add(r.meta, sql); return r; };
        // first() hides its meta, so it runs as all(); every first() here is by key or ends in LIMIT 1.
        if (k === 'first') return async (col?: string) => {
          const r = await t.all<Record<string, unknown>>();
          add(r.meta, sql);
          const row = r.results[0] ?? null;
          return col ? (row?.[col] ?? null) : row;
        };
        const v = Reflect.get(t, k);
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
    raw.set(p, s);
    sqlOf.set(p, sql);
    return p;
  };

  return new Proxy(db, {
    get(t, k) {
      if (k === 'prepare') return (q: string) => wrap(t.prepare(q), q);
      if (k === 'batch') return async (ss: D1PreparedStatement[]) => {
        const rs = await t.batch(ss.map(s => raw.get(s) ?? s));
        rs.forEach((r, i) => add(r.meta, sqlOf.get(ss[i])));
        return rs;
      };
      const v = Reflect.get(t, k);
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
}

/** Logs what a request read and wrote; over budget it is a warning, which the simulation treats as a failure. */
export function report(what: string, tally: Tally): void {
  const line = `${what} ${tally.rows} rows, ${tally.queries} queries, ${tally.written} written`;
  if (tally.rows > (BUDGETS[what] ?? READ_BUDGET)) console.warn(`OVER READ BUDGET: ${line}; most: ${tally.worst?.rows} by ${tally.worst?.sql}`);
  if (tally.written > WRITE_BUDGET) console.warn(`OVER WRITE BUDGET: ${line}`);
  console.log(`reads: ${line}`);
}
