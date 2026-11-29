// Today's D1 use against the free plan's daily allowance, and a warning to the maintainers on Telegram as it rises
// (decision 62). The numbers come from Cloudflare's analytics API, not from D1, so asking costs no reads and still
// works when the allowance has run out. Over it, every query fails until the day restarts at 00:00 UTC.

import { Telegram } from './telegram.ts';
import { T } from './text.ts';
import type { Env } from './index.ts';

export const FREE = { read: 5_000_000, written: 100_000 };
const LEVELS = [50, 80, 95, 100];

export interface Usage { read: number; written: number; readPct: number; writtenPct: number }

/** Rows read and written today (UTC), or null when the analytics token is not set or the API does not answer. */
export async function usage(env: Env): Promise<Usage | null> {
  if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID || !env.D1_DATABASE_ID) return null;
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  const res = await fetch(`${env.CF_API || 'https://api.cloudflare.com/client/v4'}/graphql`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.CF_API_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      query: `query ($accountTag: string, $filter: ZoneWorkersRequestsFilter_InputObject) { viewer {
        accounts(filter: {accountTag: $accountTag}) { d1AnalyticsAdaptiveGroups(limit: 100, filter: $filter) {
          sum { rowsRead rowsWritten } } } } }`,
      variables: {
        accountTag: env.CF_ACCOUNT_ID,
        filter: { AND: [{ datetimeHour_geq: since.toISOString(), databaseId: env.D1_DATABASE_ID }] },
      },
    }),
  });
  if (!res.ok) { console.error('usage', res.status, await res.text()); return null; }
  const json = await res.json() as any;
  const groups: { sum: { rowsRead: number; rowsWritten: number } }[] = json?.data?.viewer?.accounts?.[0]?.d1AnalyticsAdaptiveGroups;
  if (!groups) { console.error('usage', JSON.stringify(json?.errors ?? json).slice(0, 300)); return null; }
  const read = groups.reduce((n, g) => n + g.sum.rowsRead, 0);
  const written = groups.reduce((n, g) => n + g.sum.rowsWritten, 0);
  return { read, written, readPct: Math.round(read / FREE.read * 100), writtenPct: Math.round(written / FREE.written * 100) };
}

/**
 * Run by the cron every quarter hour: tells the maintainers once per level (50%, 80%, 95%, 100%) per day. The
 * level already told is kept in one site_cache row; if D1 cannot be read (the allowance is gone), it tells anyway.
 */
export async function watchUsage(env: Env): Promise<void> {
  const u = await usage(env);
  if (!u) return;
  const pct = Math.max(u.readPct, u.writtenPct);
  const level = LEVELS.filter(l => pct >= l).at(-1);
  if (!level) return;
  const day = new Date().toISOString().slice(0, 10);
  let told = 0;
  try {
    const row = await env.DB.prepare(`SELECT body FROM site_cache WHERE key = 'usage-told'`).first<{ body: string }>();
    const kept = row ? JSON.parse(row.body) as { day: string; level: number } : null;
    if (kept?.day === day) told = kept.level;
  } catch { /* the allowance is gone; say so */ }
  if (told >= level) return;
  const tg = new Telegram(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_API || undefined);
  for (const id of (env.MAINTAINER_IDS ?? '').split(/[\s,]+/).filter(Boolean).map(Number)) {
    await tg.send(id, T.usageWarning(u)).catch(err => console.error('usage warning', err));
  }
  await env.DB.prepare(`INSERT OR REPLACE INTO site_cache (key, body, at) VALUES ('usage-told', ?, ?)`)
    .bind(JSON.stringify({ day, level }), Math.floor(Date.now() / 1000)).run().catch(() => {});
}
