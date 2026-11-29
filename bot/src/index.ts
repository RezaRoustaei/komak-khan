// The Worker: Telegram's webhook, the /daily cron, a few admin routes, public progress, and the landing page.

import { Bot } from './bot.ts';
import { sendDaily } from './daily.ts';
import { Db } from './db.ts';
import { TelegramError, type Update } from './telegram.ts';

export interface Env {
  DB: D1Database;
  IMAGES: R2Bucket;
  ASSETS?: Fetcher;                 // the static site (site/)
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  ADMIN_SECRET: string;
  MAINTAINER_IDS?: string;          // comma-separated Telegram ids; a secret, since ids are personal data
  TELEGRAM_API?: string;            // only for tests
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    if (path === '/telegram' && req.method === 'POST') return telegram(req, env);
    if (path === '/api/progress' && req.method === 'GET') return progress(env);
    if (path.startsWith('/admin/')) return admin(req, env, url);
    if (env.ASSETS) return env.ASSETS.fetch(req);
    return new Response('not found', { status: 404 });
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(sendDaily(env));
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
      // Log and still return 200: Telegram would otherwise resend the same update and repeat the failure.
      console.error('update', update.update_id, err);
    }
  }
  return new Response('ok');
}

async function progress(env: Env): Promise<Response> {
  const db = new Db(env.DB);
  const [projects, credits] = await Promise.all([db.progress(), db.credits()]);
  return Response.json({ as_of: new Date().toISOString(), projects, credits }, {
    headers: { 'cache-control': 'public, max-age=300' },
  });
}

/** Routes for the maintainer's scripts, guarded by ADMIN_SECRET. */
async function admin(req: Request, env: Env, url: URL): Promise<Response> {
  if (!env.ADMIN_SECRET || req.headers.get('x-admin-secret') !== env.ADMIN_SECRET) {
    return new Response('forbidden', { status: 403 });
  }
  const path = url.pathname;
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
    return r.meta.changes ? Response.json({ project, part, open }) : new Response('no such part', { status: 404 });
  }
  if (path === '/admin/setup' && req.method === 'POST') {
    return Response.json(await new Bot(env).setup(url.origin));
  }
  if (path === '/admin/daily' && req.method === 'POST') {
    return Response.json({ sent: await sendDaily(env) });
  }
  return new Response('not found', { status: 404 });
}
