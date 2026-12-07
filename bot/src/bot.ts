// What the bot does with each Telegram update.

import { COMMANDS, T, fa, faTime } from './text.ts';
import { NOT_TEXT } from '../../shared/persian.ts';
import { Db, type Task, type User } from './db.ts';
import { Telegram, type CallbackQuery, type Keyboard, type Message, type Update } from './telegram.ts';
import type { Env } from './index.ts';

const MILESTONES = new Set([10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000]);
const DAILY_COUNTS = [3, 5, 10, 20];
const DAILY_TIMES = [8 * 60, 12 * 60, 17 * 60, 21 * 60];   // Tehran time
const MAX_TYPED = { word: 80, line: 300 };
const CREDITS_NAME_MAX = 40;
const undoKb = (taskId: number): Keyboard => [[{ text: T.undo, callback_data: `u:${taskId}` }]];

export class Bot {
  readonly tg: Telegram;
  readonly db: Db;
  private maintainers: Set<number>;

  private env: Env;

  constructor(env: Env) {
    this.env = env;
    this.tg = new Telegram(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_API || undefined);
    this.db = new Db(env.DB);
    // Maintainer ids are a secret, set on the host, not in the repository: they are people's Telegram ids.
    this.maintainers = new Set((env.MAINTAINER_IDS ?? '').split(/[\s,]+/).filter(Boolean).map(Number));
  }

  async handle(u: Update): Promise<void> {
    if (u.message) return this.onMessage(u.message);
    if (u.callback_query) return this.onButton(u.callback_query);
    // Blocking the bot arrives as a private-chat member update with status 'kicked'.
    if (u.my_chat_member?.chat.type === 'private' && u.my_chat_member.new_chat_member.status === 'kicked') {
      return this.dropFromDaily(u.my_chat_member.chat.id);
    }
  }

  /** Someone who blocked the bot gets no more /daily messages. Their answers stay: they are part of agreed text. */
  async dropFromDaily(userId: number): Promise<void> {
    await this.db.stopDaily(userId);
  }

  private async onMessage(m: Message): Promise<void> {
    // Private chats only: in a group, chat id and user id differ and we would be reading other people's messages.
    if (m.chat.type !== 'private') return;
    const chatId = m.chat.id;
    const text = (m.text ?? '').trim();
    // A maintainer replying to a message someone sent with /contact: the reply goes back to them.
    if (this.maintainers.has(chatId) && text && !text.startsWith('/') && m.reply_to_message) {
      const to = /#u(\d+)/.exec(m.reply_to_message.text ?? '')?.[1];
      if (to) {
        await this.tg.send(Number(to), T.contactReply(text));
        await this.tg.send(chatId, T.contactReplied);
        return;
      }
    }
    if (!text.startsWith('/')) {
      const user = await this.db.user(chatId);
      if (user?.writing_to_us) return this.passOn(chatId, m);
      if (!text) return;
      if (user?.awaiting_task) return this.onTyped(user, text);
      await this.tg.send(chatId, T.unknown);
      return;
    }
    const [command, ...rest] = text.split(/\s+/);
    const arg = rest.join(' ');
    // Any command ends "write to us" (it is the way to cancel it).
    if (command !== '/contact' && !(command === '/start' && arg === 'contact')) await this.db.setWriting(chatId, false);
    switch (command.split('@')[0]) {
      case '/contact': return this.askToWrite(chatId);
      case '/start': {
        if (arg === 'contact') return this.askToWrite(chatId);   // the site's "write to us" button
        // A link like t.me/<bot>?start=sur-esrafil opens that project directly.
        const project = arg ? await this.db.openProject(arg) : null;
        if (project) {
          const user = await this.db.ensureUser(chatId);
          await this.db.setProject(chatId, project.id);
          await this.tg.send(chatId, T.start);
          await this.sendNext({ ...user, project_id: project.id });
          return;
        }
        return this.chooseBook(chatId, T.start);
      }
      case '/projects': return this.chooseBook(chatId, null);
      case '/next': {
        const user = await this.db.ensureUser(chatId);
        if (user.awaiting_task) {
          // Asked to type and sent /next instead: that is a skip, so the question does not come straight back.
          const waiting = await this.db.task(user.awaiting_task);
          if (waiting) await this.db.answer(user, waiting, '', false, false);
          await this.db.setAwaiting(chatId, null);
        }
        await this.sendNext({ ...user, awaiting_task: null });
        return;
      }
      case '/me': return this.sendMe(chatId);
      case '/daily': {
        const kb: Keyboard = [DAILY_COUNTS.map(n => ({ text: fa(n), callback_data: `d:c:${n}` })),
          [{ text: T.dailyOff, callback_data: 'd:off' }]];
        await this.tg.send(chatId, T.dailyAsk, kb);
        return;
      }
      case '/name': return this.setName(chatId, arg);
      case '/help': await this.tg.send(chatId, T.help); return;
      default: await this.tg.send(chatId, T.unknown); return;
    }
  }

  /** /contact: the next message goes to the maintainers. */
  private async askToWrite(chatId: number): Promise<void> {
    if (!this.maintainers.size) { await this.tg.send(chatId, T.contactNobody); return; }
    await this.db.ensureUser(chatId);
    await this.db.setWriting(chatId, true);
    await this.tg.send(chatId, T.contactAsk);
  }

  /** Copies someone's message to each maintainer, tagged with who sent it so a reply can find them. Not stored. */
  private async passOn(chatId: number, m: Message): Promise<void> {
    await this.db.setWriting(chatId, false);
    for (const id of this.maintainers) {
      if (m.text) await this.tg.send(id, T.contactToUs(chatId, m.text));
      else {
        await this.tg.send(id, T.contactToUs(chatId));
        await this.tg.copy(id, chatId, m.message_id);
      }
    }
    await this.tg.send(chatId, T.contactSent);
  }

  private async onButton(q: CallbackQuery): Promise<void> {
    const chatId = q.from.id;
    const [kind, a, b] = (q.data ?? '').split(':');
    switch (kind) {
      case 'p': {
        // 'p:*' is "random"; otherwise a project id.
        const projectId = a === '*' ? null : a;
        const project = projectId ? await this.db.openProject(projectId) : null;
        if (projectId && !project) { await this.tg.ack(q.id); return; }
        const user = await this.db.ensureUser(chatId);
        await this.db.setProject(chatId, projectId);
        await this.tg.ack(q.id);
        await this.tg.send(chatId, project ? T.projectSet(project.title_fa) : T.randomSet);
        await this.sendNext({ ...user, project_id: projectId });
        return;
      }
      case 'a': return this.onChoice(q, Number(a), b);
      case 'u': return this.onUndo(q, Number(a));
      case 'd': {
        await this.db.ensureUser(chatId);
        await this.tg.ack(q.id);
        if (a === 'off') { await this.db.stopDaily(chatId); await this.tg.send(chatId, T.dailyStopped); return; }
        if (a === 'c') {
          await this.db.setDailyCount(chatId, Number(b));
          const kb: Keyboard = [DAILY_TIMES.map(m => ({ text: faTime(m), callback_data: `d:t:${m}` }))];
          await this.tg.send(chatId, T.dailyTimeAsk, kb);
          return;
        }
        if (a === 't') {
          await this.db.setDailyMinute(chatId, Number(b));
          const user = (await this.db.user(chatId))!;
          await this.tg.send(chatId, T.dailySet(user.daily_count ?? DAILY_COUNTS[1], Number(b)));
        }
        return;
      }
      default: await this.tg.ack(q.id);
    }
  }

  /** A button under a question: a choice index, 'n' (none of these: type it), 'x' (not text) or 's' (skip). */
  private async onChoice(q: CallbackQuery, taskId: number, pick: string): Promise<void> {
    const chatId = q.from.id;
    const [user, task] = await Promise.all([this.db.ensureUser(chatId), this.db.task(taskId)]);
    if (!task) { await this.tg.ack(q.id); return; }
    const choices = JSON.parse(task.choices) as string[];
    const caption = q.message?.caption ?? '';

    if (pick === 'n') {
      await this.db.setAwaiting(chatId, task.id);
      await this.tg.ack(q.id);
      await this.tg.send(chatId, task.near ? T.typeItNamed : T.typeIt);
      return;
    }
    const answer = pick === 's' ? '' : pick === 'x' ? NOT_TEXT : choices[Number(pick)];
    if (answer === undefined) { await this.tg.ack(q.id); return; }
    const fresh = await this.db.answer(user, task, answer, false, this.maintainers.has(chatId));
    await this.tg.ack(q.id, fresh ? undefined : T.alreadyAnswered);
    if (q.message) {
      const said = answer === NOT_TEXT ? T.notTextAnswered : answer ? T.answered(answer) : T.skipped;
      await this.tg.editQuestion(chatId, q.message.message_id, `${caption}\n\n${said}`, undoKb(task.id))
        .catch(() => {});   // the message may be too old to edit; the answer is already saved
    }
    if (user.awaiting_task) await this.db.setAwaiting(chatId, null);
    // An answer given again after undo replaces the first: the next question was already sent with that one.
    if (fresh && !await this.db.takeRedo(chatId, task.id)) await this.afterAnswer(user, answer !== '');
  }

  /** "Undo" under an answered question: takes the answer back and asks the same question again, in place. */
  private async onUndo(q: CallbackQuery, taskId: number): Promise<void> {
    const chatId = q.from.id;
    const task = await this.db.task(taskId);
    if (!task || !await this.db.undo(chatId, task, this.maintainers.has(chatId))) {
      await this.tg.ack(q.id, T.nothingToUndo);
      return;
    }
    await this.tg.ack(q.id);
    const { caption, kb, typeIt } = this.question(task);
    if (q.message?.photo) {
      await this.tg.editQuestion(chatId, q.message.message_id, caption, kb);
      if (typeIt) await this.db.setAwaiting(chatId, task.id);
    } else {
      // A typed answer was confirmed in a text message: the question comes again as a photo below it.
      if (q.message) await this.tg.editText(chatId, q.message.message_id, T.undone).catch(() => {});
      await this.sendTask(chatId, task, true);
    }
  }

  private async onTyped(user: User, text: string): Promise<void> {
    const task = await this.db.task(user.awaiting_task!);
    await this.db.setAwaiting(user.id, null);
    if (!task) { await this.sendNext(user); return; }
    if ([...text].length > MAX_TYPED[task.kind]) {
      await this.db.setAwaiting(user.id, task.id);
      await this.tg.send(user.id, T.typedTooLong);
      return;
    }
    const fresh = await this.db.answer(user, task, text, true, this.maintainers.has(user.id));
    await this.tg.send(user.id, fresh ? T.answered(text) : T.alreadyAnswered, fresh ? undoKb(task.id) : undefined);
    if (fresh && !await this.db.takeRedo(user.id, task.id)) await this.afterAnswer(user, true);
  }

  /** Thanks at milestones, the /daily batch count, then the next question. */
  private async afterAnswer(user: User, counted: boolean): Promise<void> {
    if (counted) {
      const n = await this.db.answerCount(user.id);
      if (MILESTONES.has(n)) await this.tg.send(user.id, T.milestone(n));
    }
    if (user.batch_left !== null) {
      const left = user.batch_left - 1;
      if (left <= 0) {
        await this.db.setBatch(user.id, null);
        await this.tg.send(user.id, T.dailyDone);
        return;
      }
      await this.db.setBatch(user.id, left);
    }
    await this.sendNext(user);
  }

  /** Sends the person's next question, or says there is none. Returns whether a question was sent. */
  async sendNext(user: User): Promise<boolean> {
    const maintainer = this.maintainers.has(user.id);
    const chosen = user.project_id ? await this.db.openProject(user.project_id) : null;
    const projects = chosen ? [chosen.id] : shuffle((await this.db.openProjects()).map(p => p.id));
    if (await this.sendFrom(user, projects, maintainer)) return true;

    // The chosen book has nothing left for this person: offer the other open books that still have questions.
    if (chosen) {
      const others: { id: string; title_fa: string }[] = [];
      for (const b of await this.db.openProjects()) {
        if (b.id !== chosen.id && await this.db.nextTask(user, b.id, maintainer, 1)) others.push(b);
      }
      if (others.length) {
        const kb: Keyboard = others.map(b => [{ text: b.title_fa, callback_data: `p:${b.id}` }]);
        if (others.length > 1) kb.push([{ text: T.random, callback_data: 'p:*' }]);
        await this.tg.send(user.id, T.bookFinished(chosen.title_fa), kb);
        return false;
      }
    }
    await this.tg.send(user.id, T.noMoreTasks);
    if (user.batch_left !== null) await this.db.setBatch(user.id, null);
    return false;
  }

  /** Sends the first question found in these projects, in order. */
  private async sendFrom(user: User, projects: string[], maintainer: boolean): Promise<boolean> {
    for (const pid of projects) {
      // A question whose image is missing is skipped for this person, so it cannot block them.
      for (let tries = 0; tries < 3; tries++) {
        const task = await this.db.nextTask(user, pid, maintainer);
        if (!task) break;
        if (await this.sendTask(user.id, task)) return true;
        await this.db.answer(user, task, '', false, false);
      }
    }
    return false;
  }

  /** A question's caption and buttons; `typeIt` when there is nothing to choose and the reply is typed. */
  private question(task: Task): { caption: string; kb: Keyboard; typeIt: boolean } {
    const choices = JSON.parse(task.choices) as string[];
    const skipBtn = { text: T.skip, callback_data: `a:${task.id}:s` };
    const noneBtn = { text: T.noneOfThese, callback_data: `a:${task.id}:n` };
    // Every question can be answered "not text": line finders also box ornaments, rules and stains.
    const lastRow = [{ text: T.notText, callback_data: `a:${task.id}:x` }, skipBtn];
    // A word shown without a box is named by its neighbours (tasks.near), never "in the box".
    const where = named(task);
    if (choices.length === 0) return { caption: where ? T.askTypeNamed(where) : T.askType, kb: [lastRow], typeIt: true };
    if (choices.length === 1) {
      return { caption: task.kind === 'line' ? T.askConfirmLine(choices[0]) : where ? T.askConfirmNamed(where, choices[0]) : T.askConfirm(choices[0]), typeIt: false,
        kb: [[{ text: T.yes, callback_data: `a:${task.id}:0` }], [{ ...noneBtn, text: T.noSomethingElse }], lastRow] };
    }
    if (task.kind === 'line') {
      return { caption: `${T.askLine}\n\n${choices.map((c, i) => `${fa(i + 1)}. ${c}`).join('\n\n')}`, typeIt: false,
        kb: [choices.map((_, i) => ({ text: fa(i + 1), callback_data: `a:${task.id}:${i}` })), [noneBtn], lastRow] };
    }
    return { caption: where ?? ((task.word_to ?? 0) - (task.word_from ?? 0) > 1 ? T.askWords : T.askWord), typeIt: false,
      kb: [...choices.map((c, i) => [{ text: c, callback_data: `a:${task.id}:${i}` }]), [noneBtn], lastRow] };
  }

  /** Sends a question. `again` after undo; otherwise a question coming afresh forgets any earlier undo of it. */
  private async sendTask(chatId: number, task: Task, again = false): Promise<boolean> {
    const { caption, kb, typeIt } = this.question(task);
    if (!again) await this.db.takeRedo(chatId, task.id);
    if (typeIt) {
      await this.db.ensureUser(chatId);   // the typed reply must find who it answers
      await this.db.setAwaiting(chatId, task.id);
    }
    if (task.tg_file_id) {
      await this.tg.sendPhoto(chatId, task.tg_file_id, caption, kb);
      return true;
    }
    const obj = task.image_key ? await this.env.IMAGES.get(task.image_key) : null;
    if (!obj) { console.error('missing image', task.ref); return false; }
    const msg = await this.tg.sendPhoto(chatId, await obj.arrayBuffer(), caption, kb);
    const fileId = msg.photo?.at(-1)?.file_id;
    // From now on Telegram serves this photo from its own cache.
    if (fileId) await this.db.setFileId(task.id, fileId);
    return true;
  }

  /**
   * How a person gets to a book depends on how many are open: none (say so), one (say it is the only one and
   * start it, no choosing), or several (the list and "random").
   */
  private async chooseBook(chatId: number, intro: string | null): Promise<void> {
    const books = await this.db.openProjects();
    const lead = intro ? `${intro}\n\n` : '';
    if (books.length === 0) {
      await this.tg.send(chatId, lead + T.noProjects);
      return;
    }
    if (books.length === 1) {
      // Nothing to remember yet: with one book, "random" is that book. The row comes with the first answer.
      const user = await this.db.user(chatId) ?? blankUser(chatId);
      await this.tg.send(chatId, lead + T.onlyBook(books[0].title_fa));
      await this.sendNext({ ...user, project_id: books[0].id });
      return;
    }
    const kb: Keyboard = books.map(p => [{ text: p.title_fa, callback_data: `p:${p.id}` }]);
    kb.push([{ text: T.random, callback_data: 'p:*' }]);
    await this.tg.send(chatId, lead + T.chooseProject, kb);
  }

  private async sendMe(chatId: number): Promise<void> {
    const user = await this.db.user(chatId);
    const count = user ? await this.db.answerCount(chatId) : 0;
    const daily = user?.daily_count && user.daily_minute !== null
      ? T.dailySet(user.daily_count, user.daily_minute) : null;
    // How far the open parts of the person's book (or of every open book) have come.
    const books = (user?.project_id && await this.db.openProject(user.project_id)) ? [user.project_id] : (await this.db.openProjects()).map(b => b.id);
    const parts = (await Promise.all(books.map(id => this.db.partsProgress(id)))).flat();
    await this.tg.send(chatId, T.me(count, user?.credits_name ?? null, daily, parts));
  }

  private async setName(chatId: number, arg: string): Promise<void> {
    if (!arg) { await this.tg.send(chatId, T.nameHelp); return; }
    await this.db.ensureUser(chatId);
    if (arg === '-') { await this.db.setCreditsName(chatId, null); await this.tg.send(chatId, T.nameRemoved); return; }
    const name = arg.replace(/\s+/g, ' ').trim();
    if ([...name].length > CREDITS_NAME_MAX) { await this.tg.send(chatId, T.nameTooLong); return; }
    await this.db.setCreditsName(chatId, name);
    await this.tg.send(chatId, T.nameSet(name));
  }

  /** Registers the webhook and the command menu with Telegram. */
  /** Points Telegram at this server. `keepPending` delivers what arrived while no server took updates (a move). */
  async setup(origin: string, keepPending = false): Promise<unknown> {
    const hook = await this.tg.call('setWebhook', {
      url: `${origin}/telegram`,
      secret_token: this.env.TELEGRAM_WEBHOOK_SECRET,
      allowed_updates: ['message', 'callback_query', 'my_chat_member'],
      drop_pending_updates: !keepPending,
    });
    const commands = await this.tg.call('setMyCommands', { commands: COMMANDS });
    return { hook, commands };
  }
}

/** A person as the bot sees them before anything about them is stored. */
function blankUser(id: number): User {
  return { id, known_seen: 0, known_right: 0, project_id: null, daily_count: null, daily_minute: null,
    batch_left: null, daily_sent_day: null, awaiting_task: null, credits_name: null, writing_to_us: 0, answers: 0 };
}

function shuffle<T>(xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** The caption naming a word by its neighbours, for a word question shown without a box (tasks.near). */
function named(task: Task): string | null {
  if (!task.near) return null;
  const [before, after] = JSON.parse(task.near) as [string | null, string | null];
  return before && after ? T.askBetween(before, after) : before ? T.askAfter(before) : after ? T.askBefore(after) : T.askAlone;
}
