// The bot's server, on Railway (decision 63): one process with the database (SQLite) and the line images on the
// service's volume. It answers Telegram's webhook and the admin routes (src/index.ts), serves the site, runs /daily
// every quarter hour, and copies the database to backups/ every night.
//
//   node bot/server.ts          (DATA_DIR is the volume; locally it defaults to bot/.data)
//
// Settings come from the environment: TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, ADMIN_SECRET, MAINTAINER_IDS,
// PORT, DATA_DIR.

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, sep, extname, dirname } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { Database, type Sql, type Statement } from './src/sqlite.ts';
import { Files } from './src/files.ts';
import { handle, refreshOpen, scheduled, type Env, type Host } from './src/index.ts';
import { migrate } from './src/migrate.ts';

// Calls to Telegram failed with ETIMEDOUT from connecting: Node tries each of Telegram's addresses (IPv6, IPv4) for
// only 250 ms before giving up on it, too short on a slow moment. A second each is still quick when one works.
setDefaultAutoSelectFamilyAttemptTimeout(1_000);

const BOT = dirname(fileURLToPath(import.meta.url));
const SITE = resolve(BOT, '..', 'site');
const DATA = resolve(process.env.DATA_DIR || join(BOT, '.data'));
const DB_FILE = join(DATA, 'komak-khan.sqlite');
const BACKUPS = join(DATA, 'backups');
const KEEP_BACKUPS = 7;
mkdirSync(BACKUPS, { recursive: true });

// ---- the database ----

let db = new Database(DB_FILE);
const applied = migrate(db, join(BOT, 'migrations'));
if (applied.length) console.log('migrations applied:', applied.join(', '));
db.script('PRAGMA optimize = 0x10002');

/** The bot holds this, not the Database itself, so a restore can swap the file underneath. */
const DB: Sql = {
  prepare: (q: string): Statement => db.prepare(q),
  batch: (s: Statement[]) => db.batch(s),
};

const TABLES = ['projects', 'parts', 'pages', 'lines', 'tasks', 'users', 'answers'];
const counts = (d: Database) => Object.fromEntries(TABLES.map(t => [t, Number((d.raw.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n)]));

/** A consistent copy of the live database, without stopping it. */
function copyTo(file: string): void {
  rmSync(file, { force: true });
  db.raw.prepare('VACUUM INTO ?').run(file);
}

const host: Host = {
  query(sql) {
    const ro = new Database(DB_FILE, { readOnly: true });
    try { return ro.raw.prepare(sql).all(); } finally { ro.close(); }
  },
  importSql(sql) {
    db.script('BEGIN');
    try { db.script(sql); db.script('COMMIT'); } catch (err) { db.script('ROLLBACK'); throw err; }
  },
  restore(data) {
    const next = join(DATA, 'restore.sqlite');
    for (const f of [next, `${next}-wal`, `${next}-shm`]) rmSync(f, { force: true });
    const isFile = Buffer.from(data.subarray(0, 16)).toString('latin1') === 'SQLite format 3\0';
    if (isFile) writeFileSync(next, data);
    const fresh = new Database(next);
    try {
      if (!isFile) {
        // A dump lists tables in its own order, so references are checked once it is all in, not row by row.
        const sql = new TextDecoder().decode(data);
        fresh.script('PRAGMA foreign_keys = OFF');
        const own = /^\s*BEGIN/im.test(sql);
        if (!own) fresh.script('BEGIN');
        fresh.script(sql);
        if (!own) fresh.script('COMMIT');
        fresh.script('PRAGMA foreign_keys = ON');
        const broken = fresh.raw.prepare('PRAGMA foreign_key_check').all();
        if (broken.length) throw new Error(`the dump has ${broken.length} rows pointing at rows it does not have`);
      }
      migrate(fresh, join(BOT, 'migrations'));
      if ((fresh.raw.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check !== 'ok') {
        throw new Error('the restored database fails its integrity check');
      }
    } catch (err) { fresh.close(); throw err; }
    const result = counts(fresh);
    fresh.close();
    copyTo(join(BACKUPS, `before-restore-${stamp()}.sqlite`));
    db.close();
    for (const f of [`${DB_FILE}-wal`, `${DB_FILE}-shm`]) rmSync(f, { force: true });
    renameSync(next, DB_FILE);
    db = new Database(DB_FILE);
    db.script('PRAGMA optimize = 0x10002');   // fresh statistics for the planner on the data it now has
    console.log('restored', JSON.stringify(result));
    return result;
  },
  async backup() {
    const file = join(BACKUPS, 'download.sqlite');
    copyTo(file);
    return file;
  },
};

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

/** Every night: fresh planner statistics, and a copy in backups/, keeping the last KEEP_BACKUPS. */
function nightlyBackup(): void {
  db.script('PRAGMA optimize');   // keeps the planner's statistics current as the tables grow
  copyTo(join(BACKUPS, `komak-khan-${new Date().toISOString().slice(0, 10)}.sqlite`));
  const old = readdirSync(BACKUPS).filter(f => /^komak-khan-\d{4}-\d\d-\d\d\.sqlite$/.test(f)).sort().slice(0, -KEEP_BACKUPS);
  for (const f of old) rmSync(join(BACKUPS, f));
}

// ---- the environment the bot sees ----

const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is not set`);
  return v;
};
const env: Env = {
  DB,
  IMAGES: new Files(join(DATA, 'images')),
  TELEGRAM_BOT_TOKEN: need('TELEGRAM_BOT_TOKEN'),
  TELEGRAM_WEBHOOK_SECRET: need('TELEGRAM_WEBHOOK_SECRET'),
  ADMIN_SECRET: need('ADMIN_SECRET'),
  MAINTAINER_IDS: process.env.MAINTAINER_IDS,
  TELEGRAM_API: process.env.TELEGRAM_API,
  host,
};

// ---- the site ----

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8',
};

function sitePath(pathname: string): string | null {
  let p: string;
  try { p = resolve(SITE, '.' + decodeURIComponent(pathname)); } catch { return null; }
  if (p !== SITE && !p.startsWith(SITE + sep)) return null;
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
  return existsSync(p) && statSync(p).isFile() ? p : null;
}

// ---- HTTP ----

const BODY_LIMIT = 200 * 1024 * 1024;   // an SQL dump of the whole database fits

async function serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', `${req.headers['x-forwarded-proto'] ?? 'http'}://${req.headers.host ?? 'localhost'}`);
  if ((req.method === 'GET' || req.method === 'HEAD') && !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/admin/')
      && !url.pathname.startsWith('/media/') && !url.pathname.startsWith('/open/') && url.pathname !== '/healthz') {
    const file = sitePath(url.pathname);
    if (!file) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'public, max-age=300' });
    if (req.method === 'HEAD') { res.end(); return; }
    res.end(readFileSync(file));
    return;
  }
  if (Number(req.headers['content-length'] ?? 0) > BODY_LIMIT) { res.writeHead(413).end('too large'); return; }
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const request = new Request(url, {
    method: req.method, headers,
    body: hasBody ? Readable.toWeb(req) as ReadableStream : undefined,
    ...(hasBody ? { duplex: 'half' } : {}),
  } as RequestInit);
  const response = await handle(request, env);
  const out = Object.fromEntries(response.headers);
  // A refused upload: let the rest flow past unread, and close this connection so the client opens a fresh one.
  if (hasBody && !request.bodyUsed) { req.resume(); out.connection = 'close'; }
  res.writeHead(response.status, out);
  if (!response.body || req.method === 'HEAD') { res.end(); return; }
  Readable.fromWeb(response.body as any).pipe(res);
}

const server = createServer((req, res) => {
  serve(req, res).catch(err => {
    console.error('request', req.method, req.url, err);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});
// Longer than the proxy in front keeps idle connections, so it never sends to one the server has just closed.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
const port = Number(process.env.PORT || 8787);
server.listen(port, () => console.log(`komak-khan on :${port}, data in ${DATA}`));

// ---- timers ----

// /daily at every quarter hour, as the Cloudflare cron did; never two runs at once.
let running = false;
async function quarter(): Promise<void> {
  if (!running) {
    running = true;
    try { await scheduled(env); } finally { running = false; }
  }
  const now = new Date();
  if (now.getUTCHours() === 0 && now.getUTCMinutes() < 15) {
    try { nightlyBackup(); } catch (err) { console.error('backup', err); }
    await refreshOpen(env).catch(err => console.error('open files', err));
  }
}
function nextQuarter(): void {
  const ms = 15 * 60_000;
  setTimeout(() => { quarter().catch(err => console.error('quarter', err)); nextQuarter(); }, ms - (Date.now() % ms) + 1000);
}
nextQuarter();
// The open files at start-up too, so a fresh deploy (or a new volume) has them before the first night.
setTimeout(() => { refreshOpen(env).catch(err => console.error('open files', err)); }, 5000).unref();

// Railway stops a deployment with SIGTERM: finish what is in hand, then close the database cleanly.
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    server.close();
    setTimeout(() => { db.close(); process.exit(0); }, 2000).unref();
  });
}
