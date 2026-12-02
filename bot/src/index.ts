// What the server answers: Telegram's webhook, public progress, the site's images, and the admin routes. The server
// itself (server.ts) opens the database and the image folder, serves the static site, and runs the /daily timer.

import { Bot } from './bot.ts';
import { sendDaily } from './daily.ts';
import { Db } from './db.ts';
import { RECOUNT, RECOUNT_PEOPLE } from '../../shared/counts.ts';
import { TelegramError, type Update } from './telegram.ts';
import { writeOpen } from './open.ts';
import { T } from './text.ts';
import type { Sql } from './sqlite.ts';
import type { Files } from './files.ts';

export interface Env {
  DB: Sql;
  IMAGES: Files;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  ADMIN_SECRET: string;
  MAINTAINER_IDS?: string;          // comma-separated Telegram ids; a secret, since ids are personal data
  TELEGRAM_API?: string;            // only for tests
  host?: Host;
}

/** What only the server can do with the database as a whole. */
export interface Host {
  /** Read-only rows, for the export scripts. */
  query(sql: string): unknown[];
  /** Runs SQL that changes things (an import, a hand edit) in one transaction. */
  importSql(sql: string): void;
  /**
   * Replaces the whole database with a backup (an SQLite file) or an SQL dump (wrangler's, from D1), then brings it
   * up to the latest migration. The database as it was is kept in backups/ first.
   */
  restore(data: Uint8Array): Record<string, number>;
  /** A consistent copy of the database file, for downloading. */
  backup(): Promise<string>;
}

export async function handle(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  if (path === '/telegram' && req.method === 'POST') return telegram(req, env);
  if (path === '/api/progress' && req.method === 'GET') {
    return progress(env).catch(err => {
      console.error('progress', err);   // the page says the numbers are not available right now
      return Response.json({ error: 'unavailable' }, { status: 503 });
    });
  }
  if (path.startsWith('/media/') && req.method === 'GET') return media(path, env);
  if (path.startsWith('/open/') && req.method === 'GET') return open(path, env);
  if (path.startsWith('/admin/')) return admin(req, env, url);
  if (path === '/healthz') return new Response('ok');
  return new Response('not found', { status: 404 });
}

/** Every quarter hour. */
export async function scheduled(env: Env): Promise<void> {
  await sendDaily(env).catch(err => console.error('daily', err));
}

async function telegram(req: Request, env: Env): Promise<Response> {
  // Telegram echoes the secret given to setWebhook; anything without it is not from Telegram.
  if (!env.TELEGRAM_WEBHOOK_SECRET || req.headers.get('x-telegram-bot-api-secret-token') !== env.TELEGRAM_WEBHOOK_SECRET) {
    return new Response('forbidden', { status: 403 });
  }
  const update = await req.json() as Update;
  const bot = new Bot(env);
  try {
    await bot.handle(update);
  } catch (err) {
    const chatId = update.message?.chat.id ?? update.callback_query?.from.id;
    if (err instanceof TelegramError && err.blocked) {
      if (chatId) await bot.dropFromDaily(chatId);
    } else {
      // Log and still return 200: Telegram would otherwise resend the same update and repeat the failure. Tell the
      // person, so the bot is never silent.
      console.error('update', update.update_id, err);
      if (chatId) await bot.tg.send(chatId, T.oops).catch(() => {});
    }
  }
  return new Response('ok');
}

/**
 * Images for the site that cannot live in the public repository (a line cut from a scan), kept with the question
 * images under site/ and put there with the admin image route. Only that prefix is public.
 */
async function media(path: string, env: Env): Promise<Response> {
  const name = path.slice('/media/'.length);
  if (!/^[a-z0-9-]+\.(jpg|png|webp)$/.test(name)) return new Response('not found', { status: 404 });
  const obj = await env.IMAGES.get(`site/${name}`);
  if (!obj) return new Response('not found', { status: 404 });
  const type = name.endsWith('.png') ? 'image/png' : name.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
  return new Response(obj.body, { headers: { 'content-type': type, 'cache-control': 'public, max-age=86400' } });
}

const OPEN_TYPES: Record<string, string> = {
  txt: 'text/plain; charset=utf-8', jsonl: 'application/jsonl; charset=utf-8', json: 'application/json', zip: 'application/zip',
};

/**
 * What is already open (open.ts): each book's answers (a zip with the images, and a JSONL), the page's index, and
 * the image of a question people have settled (shown on the page beside the text it became). Nothing else.
 */
async function open(path: string, env: Env): Promise<Response> {
  const name = path.slice('/open/'.length);
  const q = /^q\/(\d+)\.jpg$/.exec(name);
  if (q) {
    const task = await env.DB.prepare(`SELECT image_key FROM tasks WHERE id = ? AND status = 'done'`).bind(Number(q[1]))
      .first<{ image_key: string | null }>();
    const obj = task?.image_key ? await env.IMAGES.get(task.image_key) : null;
    if (!obj) return new Response('not found', { status: 404 });
    return new Response(obj.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=86400' } });
  }
  const m = /^[a-z0-9.-]+\.(txt|jsonl|json|zip)$/.exec(name);
  const obj = m && !name.includes('..') ? await env.IMAGES.get(`open/${name}`) : null;
  if (!m || !obj) return new Response('not found', { status: 404 });
  const headers: Record<string, string> = { 'content-type': OPEN_TYPES[m[1]], 'cache-control': 'public, max-age=300' };
  if (m[1] !== 'json') headers['content-disposition'] = `${m[1] === 'txt' ? 'inline' : 'attachment'}; filename="${name}"`;
  return new Response(obj.body, { headers });
}

/** Writes the open files again (open.ts). */
export async function refreshOpen(env: Env) {
  return writeOpen(env.DB, env.IMAGES);
}

/**
 * The site's numbers, kept in site_cache for ten minutes so a visit reads one row. They come from the kept counts
 * (decision 57), so working them out reads a row per part and per named person. `as_of` says when.
 */
async function progress(env: Env): Promise<Response> {
  const headers = { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' };
  const now = Math.floor(Date.now() / 1000);
  const kept = await env.DB.prepare(`SELECT body, at FROM site_cache WHERE key = 'progress'`).first<{ body: string; at: number }>();
  if (kept && now - kept.at < 600) return new Response(kept.body, { headers });
  const db = new Db(env.DB);
  const [projects, credits] = await Promise.all([db.progress(), db.credits()]);
  const body = JSON.stringify({ as_of: new Date(now * 1000).toISOString(), projects, credits });
  await env.DB.prepare(`INSERT OR REPLACE INTO site_cache (key, body, at) VALUES ('progress', ?, ?)`).bind(body, now).run();
  return new Response(body, { headers });
}

/** Routes for the maintainer's scripts, guarded by ADMIN_SECRET. */
async function admin(req: Request, env: Env, url: URL): Promise<Response> {
  if (!env.ADMIN_SECRET || req.headers.get('x-admin-secret') !== env.ADMIN_SECRET) {
    return new Response('forbidden', { status: 403 });
  }
  const path = url.pathname;
  const forgetProgress = () => env.DB.prepare(`DELETE FROM site_cache WHERE key = 'progress'`).run();
  // Rebuilds each part's progress counts from the tables, after a hand edit of tasks or lines (DEPLOY.md).
  if (path === '/admin/recount' && req.method === 'POST') {
    await env.DB.batch([RECOUNT, ...RECOUNT_PEOPLE].map(q => env.DB.prepare(q)));
    await forgetProgress();
    return new Response('ok');
  }
  // Question images: PUT uploads one, HEAD says whether it is there (the upload script skips those).
  if (path.startsWith('/admin/images/')) {
    const key = decodeURIComponent(path.slice('/admin/images/'.length));
    // open/ is the server's own (open.ts): nothing is put there by hand.
    if (!/^[a-z0-9-]+\/[A-Za-z0-9/_.-]+\.(jpg|png|webp)$/.test(key) || key.includes('..') || key.startsWith('open/')) {
      return new Response('bad key', { status: 400 });
    }
    if (req.method === 'HEAD') return new Response(null, { status: (await env.IMAGES.head(key)) ? 200 : 404 });
    if (req.method === 'PUT') {
      await env.IMAGES.put(key, await req.arrayBuffer());
      return new Response('ok');
    }
    if (req.method === 'DELETE') { await env.IMAGES.delete(key); return new Response('ok'); }
  }
  // A takedown removes a project's images; the SQL side is in DEPLOY.md.
  if (path.startsWith('/admin/takedown/') && req.method === 'POST') {
    const project = path.slice('/admin/takedown/'.length);
    if (!/^[a-z0-9-]+$/.test(project) || project === 'site') return new Response('bad project', { status: 400 });
    return Response.json({ removed: await env.IMAGES.deleteProject(project) });
  }
  // Opens or closes one part of a book to people: POST /admin/parts/<book>/<part>?open=1 (or 0).
  if (path.startsWith('/admin/parts/') && req.method === 'POST') {
    const [project, part] = path.slice('/admin/parts/'.length).split('/').map(decodeURIComponent);
    const open = url.searchParams.get('open') !== '0';
    const r = await new Db(env.DB).setPartOpen(project, part ?? '', open);
    await forgetProgress();   // the site shows the change at once
    return r.meta.changes ? Response.json({ project, part, open }) : new Response('no such part', { status: 404 });
  }
  if (path === '/admin/setup' && req.method === 'POST') {
    return Response.json(await new Bot(env).setup(url.origin, url.searchParams.get('keep') === '1'));
  }
  if (path === '/admin/open' && req.method === 'POST') {
    return Response.json(await refreshOpen(env));
  }
  if (path === '/admin/daily' && req.method === 'POST') {
    return Response.json({ sent: await sendDaily(env) });
  }
  if (!env.host) return new Response('not found', { status: 404 });
  // Read-only SQL for the export scripts and tools/sql.ts.
  if (path === '/admin/query' && req.method === 'POST') {
    try { return Response.json(env.host.query(await req.text())); }
    catch (err) { return new Response(String((err as Error).message), { status: 400 }); }
  }
  // SQL that changes things, in one transaction: a book's import (import/build.ts writes it), a hand edit
  // (tools/sql.ts). The site's numbers are worked out again afterwards.
  if (path === '/admin/sql' && req.method === 'POST') {
    try { env.host.importSql(await req.text()); }
    catch (err) { return new Response(String((err as Error).message), { status: 400 }); }
    await forgetProgress();
    return new Response('ok');
  }
  // The whole database from a backup or an SQL dump: going back to a backup, or moving hosts. Needs ?really=1.
  if (path === '/admin/restore' && req.method === 'POST' && url.searchParams.get('really') === '1') {
    return Response.json(env.host.restore(new Uint8Array(await req.arrayBuffer())));
  }
  if (path === '/admin/backup' && req.method === 'GET') {
    const file = await env.host.backup();
    const { createReadStream } = await import('node:fs');
    const { Readable } = await import('node:stream');
    return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream,
      { headers: { 'content-type': 'application/vnd.sqlite3', 'content-disposition': 'attachment; filename="komak-khan.sqlite"' } });
  }
  return new Response('not found', { status: 404 });
}
