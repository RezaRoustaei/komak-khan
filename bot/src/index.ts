// The Worker: Telegram's webhook, the /daily cron, a few admin routes, public progress, and the landing page.

import { Bot } from './bot.ts';
import { sendDaily } from './daily.ts';
import { Db } from './db.ts';
import { RECOUNT, RECOUNT_PEOPLE } from '../../shared/counts.ts';
import { TelegramError, type Update } from './telegram.ts';
import { T } from './text.ts';
import { metered, report, type Tally } from './metered.ts';
import { usage, watchUsage } from './usage.ts';

export interface Env {
  DB: D1Database;
  IMAGES: R2Bucket;
  ASSETS?: Fetcher;                 // the static site (site/)
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  ADMIN_SECRET: string;
  MAINTAINER_IDS?: string;          // comma-separated Telegram ids; a secret, since ids are personal data
  TELEGRAM_API?: string;            // only for tests
  // For the usage watcher (decision 62): a token that may only read account analytics, the account it is for, and
  // the database to watch. Without them there is no watcher and /usage says so.
  CF_API_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  D1_DATABASE_ID?: string;
  CF_API?: string;                  // only for tests
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    // Admin routes may read everything on purpose (a recount); everything else is held to the read budget.
    if (path.startsWith('/admin/')) return admin(req, env, url);
    const tally: Tally = { rows: 0, written: 0, queries: 0 };
    const m = { ...env, DB: metered(env.DB, tally) };
    try {
      if (path === '/telegram' && req.method === 'POST') return await telegram(req, m);
      if (path === '/api/progress' && req.method === 'GET') {
        return await progress(m).catch(err => {
          console.error('progress', err);   // the page says the numbers are not available right now
          return Response.json({ error: 'unavailable' }, { status: 503 });
        });
      }
    } finally {
      if (tally.queries) report(path, tally);
    }
    if (path.startsWith('/media/') && req.method === 'GET') return media(path, env);
    if (env.ASSETS) return env.ASSETS.fetch(req);
    return new Response('not found', { status: 404 });
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const tally: Tally = { rows: 0, written: 0, queries: 0 };
    ctx.waitUntil(sendDaily({ ...env, DB: metered(env.DB, tally) }).finally(() => report('daily', tally)));
    ctx.waitUntil(watchUsage(env).catch(err => console.error('usage watch', err)));
  },
} satisfies ExportedHandler<Env>;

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
    if (err instanceof TelegramError && err.blocked) {
      const chatId = update.message?.chat.id ?? update.callback_query?.from.id;
      if (chatId) await bot.dropFromDaily(chatId);
    } else {
      // Log and still return 200: Telegram would otherwise resend the same update and repeat the failure. Tell the
      // person, so the bot is never silent; past D1's daily allowance every query fails until 00:00 UTC.
      console.error('update', update.update_id, err);
      const chatId = update.message?.chat.id ?? update.callback_query?.from.id;
      const resting = /limit|exceed|quota/i.test(String((err as Error)?.message ?? err));
      if (chatId) await bot.tg.send(chatId, resting ? T.resting : T.oops).catch(() => {});
    }
  }
  return new Response('ok');
}

/**
 * Images for the site that cannot live in the public repository (a line cut from a scan), kept in the bucket under
 * site/ and put there with the admin image route. Only that prefix is public; question images stay private.
 */
async function media(path: string, env: Env): Promise<Response> {
  const name = path.slice('/media/'.length);
  if (!/^[a-z0-9-]+\.(jpg|png|webp)$/.test(name)) return new Response('not found', { status: 404 });
  const obj = await env.IMAGES.get(`site/${name}`);
  if (!obj) return new Response('not found', { status: 404 });
  const type = name.endsWith('.png') ? 'image/png' : name.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
  return new Response(obj.body, { headers: { 'content-type': type, 'cache-control': 'public, max-age=86400' } });
}

/**
 * The site's numbers, kept in site_cache for ten minutes so a visit reads one row (D1's free plan limits rows
 * read per day). `as_of` says when they were counted.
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
  // Rebuilds each part's progress counts from the tables, after a hand edit of tasks or lines (DEPLOY.md).
  if (path === '/admin/recount' && req.method === 'POST') {
    await env.DB.batch([RECOUNT, ...RECOUNT_PEOPLE].map(q => env.DB.prepare(q)));
    await env.DB.prepare(`DELETE FROM site_cache WHERE key = 'progress'`).run();
    return new Response('ok');
  }
  // Question images: PUT uploads one, HEAD says whether it is there (the upload script skips those).
  if (path.startsWith('/admin/images/')) {
    const key = decodeURIComponent(path.slice('/admin/images/'.length));
    if (!/^[a-z0-9-]+\/[A-Za-z0-9/_.-]+\.jpg$/.test(key)) return new Response('bad key', { status: 400 });
    if (req.method === 'HEAD') return new Response(null, { status: (await env.IMAGES.head(key)) ? 200 : 404 });
    if (req.method === 'PUT') {
      await env.IMAGES.put(key, req.body, { httpMetadata: { contentType: 'image/jpeg' } });
      return new Response('ok');
    }
    if (req.method === 'DELETE') { await env.IMAGES.delete(key); return new Response('ok'); }
  }
  // A takedown removes a project's images; the SQL side is in DEPLOY.md.
  if (path.startsWith('/admin/takedown/') && req.method === 'POST') {
    const project = path.slice('/admin/takedown/'.length);
    let removed = 0, cursor: string | undefined;
    do {
      const list = await env.IMAGES.list({ prefix: `${project}/`, cursor });
      if (list.objects.length) await env.IMAGES.delete(list.objects.map(o => o.key));
      removed += list.objects.length;
      cursor = list.truncated ? list.cursor : undefined;
    } while (cursor);
    return Response.json({ removed });
  }
  // Opens or closes one part of a book to people: POST /admin/parts/<book>/<part>?open=1 (or 0).
  if (path.startsWith('/admin/parts/') && req.method === 'POST') {
    const [project, part] = path.slice('/admin/parts/'.length).split('/').map(decodeURIComponent);
    const open = url.searchParams.get('open') !== '0';
    const r = await new Db(env.DB).setPartOpen(project, part ?? '', open);
    await env.DB.prepare(`DELETE FROM site_cache WHERE key = 'progress'`).run();   // the site shows the change at once
    return r.meta.changes ? Response.json({ project, part, open }) : new Response('no such part', { status: 404 });
  }
  if (path === '/admin/setup' && req.method === 'POST') {
    return Response.json(await new Bot(env).setup(url.origin));
  }
  if (path === '/admin/usage' && req.method === 'GET') {
    return Response.json((await usage(env)) ?? { error: 'CF_API_TOKEN, CF_ACCOUNT_ID or D1_DATABASE_ID not set' });
  }
  if (path === '/admin/daily' && req.method === 'POST') {
    // The same run the cron makes, so held to the same budget.
    const tally: Tally = { rows: 0, written: 0, queries: 0 };
    const sent = await sendDaily({ ...env, DB: metered(env.DB, tally) });
    report('daily', tally);
    return Response.json({ sent });
  }
  return new Response('not found', { status: 404 });
}
