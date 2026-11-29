// The /daily sender, run by the server every quarter hour.
//
// Each run sends to the people whose chosen time has passed today and who have not had today's batch, up to PER_RUN
// of them, so a run stays short; a bigger group spreads over the next runs, and a run that failed is made up by the
// next one.

import { Bot } from './bot.ts';
import { T } from './text.ts';
import { TelegramError } from './telegram.ts';
import type { Env } from './index.ts';

const PER_RUN = 100;   // a run every quarter hour; Telegram takes about 30 messages a second from a bot

export async function sendDaily(env: Env): Promise<number> {
  const bot = new Bot(env);
  const { users, day } = await bot.db.dueForDaily(PER_RUN);
  let sent = 0;
  for (const user of users) {
    // Marked first: if sending fails half way, the person gets at most one batch today, never two.
    await bot.db.markDailySent(user.id, day, user.daily_count!);
    try {
      await bot.tg.send(user.id, T.dailyHello(user.daily_count!));
      if (await bot.sendNext({ ...user, batch_left: user.daily_count })) sent++;
    } catch (err) {
      if (err instanceof TelegramError && err.blocked) await bot.dropFromDaily(user.id);
      else console.error('daily', err);
    }
  }
  return sent;
}
