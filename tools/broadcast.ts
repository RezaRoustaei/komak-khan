// Sends one message from the bot to everyone who uses it (a pause for maintenance, a short announcement):
//
//   node tools/broadcast.ts "متن پیام"            sends it
//   node tools/broadcast.ts "متن پیام" --dry      says how many people it would reach; sends nothing
//
// The people come from the live database (through the admin route, KOMAK_BOT_URL and ADMIN_SECRET in .env); the
// message goes out through Telegram with TELEGRAM_BOT_TOKEN. Someone who blocked the bot is skipped. Ids are used
// only to send and are never printed or kept.

import { env } from '../shared/env.ts';
import { Telegram, TelegramError } from '../bot/src/telegram.ts';

const text = process.argv[2];
if (!text || text.startsWith('--')) { console.error('usage: node tools/broadcast.ts "<message>" [--dry]'); process.exit(1); }
const dry = process.argv.includes('--dry');

const base = env('KOMAK_BOT_URL').replace(/\/$/, '');
const res = await fetch(`${base}/admin/query`, {
  method: 'POST', headers: { 'x-admin-secret': env('ADMIN_SECRET') },
  body: '/* scan ok: broadcast, everyone */ SELECT id FROM users',
});
if (!res.ok) { console.error(res.status, await res.text()); process.exit(1); }
const body = await res.json() as { results?: { id: number }[] } | { id: number }[];
const ids = (Array.isArray(body) ? body : body.results ?? []).map(r => r.id);
if (dry) { console.log(`would send to ${ids.length} people`); process.exit(0); }

const tg = new Telegram(env('TELEGRAM_BOT_TOKEN'));
let sent = 0, blocked = 0, failed = 0;
for (const id of ids) {
  try { await tg.send(id, text); sent++; }
  catch (err) { if (err instanceof TelegramError && err.blocked) blocked++; else { failed++; console.error((err as Error).message); } }
  await new Promise(r => setTimeout(r, 50));   // well under Telegram's 30 messages a second
}
console.log(`sent to ${sent}, ${blocked} had blocked the bot, ${failed} failed`);
