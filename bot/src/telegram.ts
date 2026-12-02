// A thin wrapper over the Telegram Bot API: only the calls and fields the bot uses.

export interface Update {
  update_id: number;
  message?: Message;
  callback_query?: CallbackQuery;
  my_chat_member?: { chat: Chat; from: TgUser; new_chat_member: { status: string } };
}
export interface Message {
  message_id: number;
  chat: Chat;
  from?: TgUser;
  text?: string;
  caption?: string;
  photo?: { file_id: string; width: number; height: number }[];
  reply_to_message?: Message;
}
export interface CallbackQuery {
  id: string;
  from: TgUser;
  message?: Message;
  data?: string;
}
// Only `id` is ever read. Names and usernames arrive with every update but are deliberately never stored.
export interface Chat { id: number; type: string }
export interface TgUser { id: number }

export interface Button { text: string; callback_data: string }
export type Keyboard = Button[][];

export class TelegramError extends Error {
  readonly code: number;
  readonly description: string;
  constructor(code: number, description: string) {
    super(`Telegram ${code}: ${description}`);
    this.code = code;
    this.description = description;
  }
  /** 403 means the person blocked the bot or never started it: stop writing to them. */
  get blocked(): boolean { return this.code === 403; }
}

export class Telegram {
  /** `api` is overridable so tests can point the bot at a fake Telegram. */
  private token: string;
  private api: string;
  constructor(token: string, api = 'https://api.telegram.org') { this.token = token; this.api = api; }

  async call<T = unknown>(method: string, body: Record<string, unknown> | FormData): Promise<T> {
    const isForm = body instanceof FormData;
    const res = await fetch(`${this.api}/bot${this.token}/${method}`, {
      method: 'POST',
      headers: isForm ? undefined : { 'content-type': 'application/json' },
      body: isForm ? body : JSON.stringify(body),
    });
    const data = await res.json() as { ok: boolean; result?: T; error_code?: number; description?: string };
    if (!data.ok) throw new TelegramError(data.error_code ?? res.status, data.description ?? '');
    return data.result as T;
  }

  /** Copies any message (text, photo, file) into another chat, without "forwarded from". */
  copy(toChat: number, fromChat: number, messageId: number) {
    return this.call('copyMessage', { chat_id: toChat, from_chat_id: fromChat, message_id: messageId });
  }

  send(chatId: number, text: string, keyboard?: Keyboard) {
    return this.call<Message>('sendMessage', {
      chat_id: chatId,
      text,
      ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
    });
  }

  /** Sends a photo by Telegram file id, or uploads the bytes. Returns the message (its photo carries a file id). */
  sendPhoto(chatId: number, photo: string | ArrayBuffer, caption: string, keyboard?: Keyboard) {
    if (typeof photo === 'string') {
      return this.call<Message>('sendPhoto', {
        chat_id: chatId, photo, caption,
        ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
      });
    }
    const form = new FormData();
    form.set('chat_id', String(chatId));
    form.set('caption', caption);
    if (keyboard) form.set('reply_markup', JSON.stringify({ inline_keyboard: keyboard }));
    form.set('photo', new Blob([photo], { type: 'image/jpeg' }), 'line.jpg');
    return this.call<Message>('sendPhoto', form);
  }

  /**
   * Replaces a photo message's caption and buttons: an answered question loses its choices (so it cannot be
   * answered twice) and keeps only "undo"; undo puts the choices back.
   */
  editQuestion(chatId: number, messageId: number, caption: string, keyboard: Keyboard = []) {
    return this.call('editMessageCaption', {
      chat_id: chatId, message_id: messageId, caption, reply_markup: { inline_keyboard: keyboard },
    });
  }

  editText(chatId: number, messageId: number, text: string, keyboard: Keyboard = []) {
    return this.call('editMessageText', {
      chat_id: chatId, message_id: messageId, text, reply_markup: { inline_keyboard: keyboard },
    });
  }

  /** Stops the button's loading spinner; `text` shows briefly as a toast. */
  ack(callbackId: string, text?: string) {
    return this.call('answerCallbackQuery', { callback_query_id: callbackId, ...(text ? { text } : {}) });
  }
}
