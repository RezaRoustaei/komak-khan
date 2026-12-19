// End-to-end check of the bot against a fake Telegram, with its own database and image folder (no network).
//
//   node bot/test/simulate.ts        (from the repository root; needs $KOMAK_DATA/books/sur-esrafil)
//
// Makes two small test books in a temporary folder from pages of Sur-e Esrafil's book folder (one with held-out
// pages, one tiny), builds them, starts a fake Telegram API that records every call, runs the bot's server pointed
// at it with a fresh data folder, imports the books and uploads the images, and plays volunteers through the main
// paths. Last, on a database padded with a busy day, it checks that no query reads more than it should.

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { rmSync, writeFileSync, existsSync, readFileSync, mkdtempSync, mkdirSync, symlinkSync, copyFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { dataDir } from '../../shared/env.ts';
import { asksGaf } from '../../shared/persian.ts';

const BOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = join(BOT, '..');
const TG_PORT = 8790, BOT_PORT = 8799;
const BASE = `http://localhost:${BOT_PORT}`;
const SECRET = 'test-webhook-secret', ADMIN = 'test-admin-secret', MAINTAINER = 900;

// ---- fake Telegram ----
interface Call { method: string; body: any }
let calls: Call[] = [];
let msgId = 1;
const blocked = new Set<number>();
const tg = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks);
  const method = req.url!.split('/').pop()!;
  let body: any = {};
  if ((req.headers['content-type'] ?? '').includes('json')) body = JSON.parse(raw.toString());
  else {
    // multipart: pull out the text fields; the photo itself is only measured
    const text = raw.toString('latin1');
    for (const m of text.matchAll(/name="([^"]+)"\r\n\r\n([\s\S]*?)\r\n--/g)) body[m[1]] = Buffer.from(m[2], 'latin1').toString('utf8');
    body.photo_bytes = raw.length;
    if (body.reply_markup) body.reply_markup = JSON.parse(body.reply_markup);
  }
  calls.push({ method, body });
  const chat = Number(body.chat_id);
  if (blocked.has(chat)) {
    res.end(JSON.stringify({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }));
    return;
  }
  let result: any = true;
  if (method === 'sendMessage') result = { message_id: msgId++, chat: { id: chat, type: 'private' }, text: body.text };
  if (method === 'sendPhoto') result = { message_id: msgId++, chat: { id: chat, type: 'private' }, caption: body.caption,
    photo: [{ file_id: `small-${msgId}`, width: 90, height: 20 }, { file_id: `file-${msgId}`, width: 900, height: 200 }] };
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ ok: true, result }));
});
await new Promise<void>(r => tg.listen(TG_PORT, r));

// ---- test books, built in a temporary data folder ----
const realBook = dataDir('books', 'sur-esrafil');
const realData = dataDir();
const TMP = mkdtempSync(join(tmpdir(), 'komak-sim-'));
process.env.KOMAK_DATA = TMP;   // everything below reads and writes here, never the real data
// The import reads word positions with Tesseract (import/locate.ts); its Persian model is data, shared read-only.
if (existsSync(join(realData, 'tessdata'))) symlinkSync(join(realData, 'tessdata'), join(TMP, 'tessdata'));
const { build } = await import('../../import/build.ts');
const allLines = readFileSync(join(realBook, 'lines.jsonl'), 'utf8').trim().split('\n');
const realProfile = JSON.parse(readFileSync(join(realBook, 'book.json'), 'utf8'));
function makeBook(id: string, rows: string[], profile: object) {
  const dir = join(TMP, 'books', id);
  mkdirSync(dir, { recursive: true });
  symlinkSync(join(realBook, 'images'), join(dir, 'images'));
  writeFileSync(join(dir, 'lines.jsonl'), rows.join('\n') + '\n');
  // Only the lines copied here: the real book's not_for_khana names pages these test books do not have.
  const kept = new Set(rows.map(r => JSON.parse(r).line));
  const notForKhana = (realProfile.not_for_khana ?? []).filter((r: string) => kept.has(r));
  writeFileSync(join(dir, 'book.json'), JSON.stringify({ ...realProfile, id, not_for_khana: notForKhana, ...profile }));
  if (id === 'sur-esrafil') copyFileSync(join(realBook, 'dataset-card.md'), join(dir, 'dataset-card.md'));
}
const onPages = (pages: string[]) => allLines.filter(l => pages.includes(JSON.parse(l).page));
makeBook('sur-esrafil', onPages(['p11', 'p12', 'p53', 'p54', 'p55', 'p56']), { takedown_contact: 'test contact', held_out_parts: ['6'], open_parts: ['6'] });
makeBook('second', onPages(['p13']).slice(0, 6), { title_fa: 'کتاب دوم', takedown_contact: 'test contact', held_out_parts: [], open_parts: ['1'] });
makeBook('unready', onPages(['p14']).slice(0, 3), { takedown_contact: '', open_parts: [] });

// ---- the server, with its own data folder ----
const DATA = join(TMP, 'server');
process.env.DATA_DIR = DATA;   // the export scripts read the same database
const dev = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(BOT, 'server.ts')], {
  cwd: BOT, stdio: 'pipe',
  env: { ...process.env, PORT: String(BOT_PORT), DATA_DIR: DATA, TELEGRAM_BOT_TOKEN: 'test', TELEGRAM_WEBHOOK_SECRET: SECRET,
    ADMIN_SECRET: ADMIN, MAINTAINER_IDS: String(MAINTAINER), TELEGRAM_API: `http://localhost:${TG_PORT}` },
});
let devLog = '';
dev.stdout.on('data', d => devLog += d); dev.stderr.on('data', d => devLog += d);
dev.on('exit', (code, signal) => devLog += `\nserver exited: ${code ?? signal}\n`);
const cleanup = () => {
  dev.kill(); tg.close();
  rmSync(TMP, { recursive: true, force: true });
};
process.on('exit', cleanup);
for (let i = 0; ; i++) {
  try { if ((await fetch(BASE + '/healthz')).ok) break; } catch {}
  if (i > 60) { console.log(devLog); throw new Error('the server did not start'); }
  await new Promise(r => setTimeout(r, 250));
}
// The test's own look at the database: the same file, beside the server (WAL lets both use it).
const { DatabaseSync } = await import('node:sqlite');
const openDb = () => { const d = new DatabaseSync(join(DATA, 'komak-khan.sqlite')); d.exec('PRAGMA busy_timeout = 5000'); return d; };
let sqlDb = openDb();
const sql = (q: string): any[] => sqlDb.prepare(q).all();
const admin = (path: string, body?: BodyInit, method = 'POST') =>
  fetch(BASE + path, { method, headers: { 'x-admin-secret': ADMIN }, body });
for (const id of ['sur-esrafil', 'second']) {
  await build(id);
  const r = await admin('/admin/sql', readFileSync(join(TMP, 'build', id, 'import.sql'), 'utf8'));
  assert.ok(r.ok, `import ${id}: ${await r.text()}`);
}
sql(`UPDATE projects SET status = 'open' WHERE id = 'sur-esrafil'`);   // 'second' opens later in the run

let updateId = 1;
async function update(u: object) {
  const res = await fetch(BASE + '/telegram', {
    method: 'POST', headers: { 'x-telegram-bot-api-secret-token': SECRET, 'content-type': 'application/json' },
    body: JSON.stringify({ update_id: updateId++, ...u }),
  });
  assert.equal(res.status, 200);
}
const say = (user: number, text: string) =>
  update({ message: { message_id: 1, chat: { id: user, type: 'private' }, from: { id: user }, text } });
const press = (user: number, data: string, caption = 'q') =>
  update({ callback_query: { id: 'cb', from: { id: user }, data, message: { message_id: 1, chat: { id: user, type: 'private' }, caption } } });
// A button under a photo (a question), as Telegram sends it: undo edits that photo in place.
const pressPhoto = (user: number, data: string, caption = 'q') =>
  update({ callback_query: { id: 'cb', from: { id: user }, data, message: { message_id: 1, chat: { id: user, type: 'private' }, caption,
    photo: [{ file_id: 'f', width: 900, height: 200 }] } } });
const take = () => { const c = calls; calls = []; return c; };
const lastPhoto = (cs: Call[]) => cs.filter(c => c.method === 'sendPhoto').at(-1)!;
const taskIdOf = (c: Call) => Number(c.body.reply_markup.inline_keyboard[0][0].callback_data.split(':')[1]);
let checks = 0;
const ok = (cond: unknown, what: string) => { assert.ok(cond, what); checks++; console.log('  ✓', what); };

try {
  // Upload the question images of the earliest questions in each book (the run reaches only those).
  const keys: { image_key: string }[] = sql(`SELECT image_key FROM tasks`);
  for (const { image_key } of keys) {
    const [book, ...rest] = image_key.split('/');
    const res = await fetch(`${BASE}/admin/images/${encodeURIComponent(image_key)}`, {
      method: 'PUT', headers: { 'x-admin-secret': ADMIN },
      body: readFileSync(join(TMP, 'build', book, 'images', ...rest)),
    });
    assert.ok(res.ok);
  }

  console.log('book folders');
  let refused = '';
  try { await build('unready'); } catch (e) { refused = (e as Error).message; }
  ok(refused.includes('takedown_contact'), 'a book without a takedown contact is refused');
  ok(sql(`SELECT COUNT(*) n FROM pages WHERE project_id = 'sur-esrafil' AND split = 'test'`)[0].n === 4 &&
     sql(`SELECT COUNT(*) n FROM pages WHERE project_id = 'sur-esrafil' AND split = 'test' AND ref NOT IN ('p53','p54','p55','p56')`)[0].n === 0,
     'exactly the held-out pages are marked test');
  ok(sql(`SELECT part FROM parts WHERE project_id = 'sur-esrafil' AND open = 1`).map((r: any) => r.part).join() === '6',
     'only the parts book.json lists are open after import');

  console.log('security');
  ok((await fetch(BASE + '/telegram', { method: 'POST', body: '{}' })).status === 403, 'webhook without secret is refused');
  ok((await fetch(BASE + '/admin/setup', { method: 'POST' })).status === 403, 'admin without secret is refused');

  console.log('first visit, one book open');
  await say(1, '/start');
  let c = take();
  ok(c[0].method === 'sendMessage' && c[0].body.text.includes('آزاد'), '/start says where answers go');
  ok(c[0].body.text.includes('فعلاً فقط') && !c[0].body.reply_markup, 'with one book open it says so, with no choosing');
  ok(c.some(x => x.method === 'sendPhoto' && x.body.photo_bytes > 1000), 'and the first question follows at once (photo uploaded)');
  ok(sql('SELECT COUNT(*) n FROM users')[0].n === 0, 'nothing is stored before the first answer');
  take();

  await press(1, 'p:sur-esrafil');
  c = take();
  let photo = lastPhoto(c);
  ok(photo && photo.body.photo, 'choosing the book sends the question again, now by Telegram\'s file id');
  const t1 = taskIdOf(photo);
  const task1 = sql(`SELECT * FROM tasks WHERE id = ${t1}`)[0];
  ok(task1.tg_file_id?.startsWith('file-'), "Telegram's file id is kept for the next send");
  ok(JSON.stringify(Object.keys(sql('SELECT * FROM users WHERE id = 1')[0]).sort()) ===
     JSON.stringify(['answers', 'awaiting_task', 'batch_left', 'credits_name', 'daily_count', 'daily_minute', 'daily_sent_day', 'id', 'known_seen', 'known_right', 'project_id', 'writing_to_us'].sort()),
     'the user row holds only the allowed fields');

  console.log('agreement');
  const choices1 = JSON.parse(task1.choices);
  await press(1, `a:${t1}:0`);
  c = take();
  ok(c.some(x => x.method === 'editMessageCaption' && x.body.caption.includes('✓')), 'the answered question loses its buttons and shows the answer');
  const photo2 = lastPhoto(c);
  ok(photo2 && taskIdOf(photo2) !== t1, 'the next question follows');
  let st = sql(`SELECT status, result FROM tasks WHERE id = ${t1}`)[0];
  if (task1.answers_needed === 1) ok(st.status === 'done' && st.result === choices1[0], `a ${task1.doubt} question is settled by one answer`);
  if (task1.machine_answer) ok(st.status === (choices1[0] === task1.machine_answer ? 'done' : 'open'),
    "where Fable's reading is one vote, one person settles it only by answering the same");

  // A question needing two people: once someone has started it, the next person gets it first.
  const tb = sql(`SELECT * FROM tasks WHERE project_id = 'sur-esrafil' AND part = '6' AND answers_needed = 2 AND machine_answer IS NULL AND status = 'open' AND answer_count = 0 AND choices <> '[]' ORDER BY id LIMIT 1`)[0];
  await press(1, `a:${tb.id}:0`); take();
  ok(sql(`SELECT status FROM tasks WHERE id = ${tb.id}`)[0].status === 'open', 'one answer is not enough where two are needed');
  await say(2, '/start'); take();
  await press(2, 'p:sur-esrafil');
  c = take();
  // Started questions come first (here tb, or the first question if person 1 answered it unlike Fable).
  ok(sql(`SELECT answer_count FROM tasks WHERE id = ${taskIdOf(lastPhoto(c))}`)[0].answer_count > 0, 'a second person gets a started question first');
  await press(2, `a:${tb.id}:0`); take();
  st = sql(`SELECT status, result FROM tasks WHERE id = ${tb.id}`)[0];
  ok(st.status === 'done' && st.result === JSON.parse(tb.choices)[0], 'two matching answers settle it');

  await press(1, `a:${t1}:0`);
  c = take();
  ok(c.some(x => x.method === 'answerCallbackQuery' && x.body.text), 'pressing an old button twice is refused politely');

  console.log('disagreement and dispute');
  // A 'letters' question needs 2 of up to 3.
  const lt = sql(`SELECT * FROM tasks WHERE project_id = 'sur-esrafil' AND part = '6' AND doubt = 'letters' AND machine_answer IS NULL AND json_array_length(choices) >= 2 AND status = 'open' AND answer_count = 0 ORDER BY id LIMIT 1`)[0];
  await press(11, `a:${lt.id}:0`); await press(12, `a:${lt.id}:1`); take();
  ok(sql(`SELECT status FROM tasks WHERE id = ${lt.id}`)[0].status === 'open', 'two different answers leave it open');
  await press(13, `a:${lt.id}:1`); take();
  st = sql(`SELECT status, result FROM tasks WHERE id = ${lt.id}`)[0];
  ok(st.status === 'done' && st.result === JSON.parse(lt.choices)[1], 'a third answer breaks the tie');
  const lt2 = sql(`SELECT * FROM tasks WHERE project_id = 'sur-esrafil' AND part = '6' AND doubt = 'letters' AND machine_answer IS NULL AND json_array_length(choices) >= 3 AND status = 'open' AND id <> ${lt.id} ORDER BY id LIMIT 1`)[0];
  if (lt2) {
    await press(11, `a:${lt2.id}:0`); await press(12, `a:${lt2.id}:1`); await press(13, `a:${lt2.id}:2`); take();
    ok(sql(`SELECT status FROM tasks WHERE id = ${lt2.id}`)[0].status === 'disputed', 'three different answers make it disputed');
    await say(MAINTAINER, '/next');
    c = take();
    ok(taskIdOf(lastPhoto(c)) === lt2.id, 'a maintainer is shown disputed questions first');
    await press(MAINTAINER, `a:${lt2.id}:2`); take();
    st = sql(`SELECT status, result, known_answer FROM tasks WHERE id = ${lt2.id}`)[0];
    ok(st.status === 'done' && st.known_answer === st.result, "the maintainer's answer settles it and becomes a known answer");
  }

  console.log('known answers');
  await press(14, `a:${lt2.id}:0`); take();   // a newcomer answers the known question wrongly (known is choice 2)
  const u14 = sql('SELECT known_seen, known_right FROM users WHERE id = 14')[0];
  ok(u14.known_seen === 1 && u14.known_right === 0, 'a wrong answer on a known question lowers the hidden score');

  console.log('typing');
  const tt = sql(`SELECT * FROM tasks WHERE project_id = 'sur-esrafil' AND part = '6' AND status = 'open' AND id NOT IN (${t1}) ORDER BY id DESC LIMIT 1`)[0];
  await press(3, `a:${tt.id}:n`);
  c = take();
  ok(c.at(-1)!.body.text.includes('بنویسید'), '"none of these" asks the person to type');
  await say(3, '  نوشتهٔ   من ');
  c = take();
  const typed = sql(`SELECT answer, typed FROM answers WHERE task_id = ${tt.id} AND user_id = 3`)[0];
  ok(typed.answer === 'نوشتهٔ من' && typed.typed === 1, 'the typed answer is saved, tidied');
  // (The next question may itself be one to type, so the bot can be waiting again, but not for this one.)
  ok(sql('SELECT awaiting_task FROM users WHERE id = 3')[0].awaiting_task !== tt.id, 'and the bot stops waiting for that answer');

  console.log('skip');
  await press(4, `a:${tt.id}:s`); take();
  ok(sql(`SELECT answer FROM answers WHERE task_id = ${tt.id} AND user_id = 4`)[0].answer === '', 'a skip is recorded so the question does not come back');

  console.log('not text, and /next while typing');
  const nt = sql(`SELECT * FROM tasks WHERE project_id = 'sur-esrafil' AND part = '6' AND status = 'open' AND id NOT IN (${t1}, ${tt.id}) ORDER BY id DESC LIMIT 1`)[0];
  const kbRows = (call: Call) => call.body.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data);
  await say(5, '/next'); c = take();
  const shown = lastPhoto(c);
  ok(kbRows(shown).some((d: string) => d.endsWith(':x')) && kbRows(shown).some((d: string) => d.endsWith(':n')),
     'every question offers "not text" and "type it"');
  await press(5, `a:${nt.id}:x`); c = take();
  ok(sql(`SELECT answer FROM answers WHERE task_id = ${nt.id} AND user_id = 5`)[0].answer === '[متن نیست]', '"not text" is saved as an answer');
  const sent = taskIdOf(shown);
  await press(6, `a:${sent}:n`); take();
  await say(6, '/next'); c = take();
  ok(sql(`SELECT answer FROM answers WHERE task_id = ${sent} AND user_id = 6`)[0]?.answer === '' &&
     taskIdOf(lastPhoto(c)) !== sent, '/next instead of typing skips the question, and a different one follows');

  console.log('finishing a line');
  const line = sql(`SELECT l.id, l.parts, l.suggested FROM lines l JOIN pages pg ON pg.id = l.page_id WHERE pg.project_id = 'sur-esrafil' AND pg.part = '6' AND l.status = 'open'
    AND (SELECT COUNT(*) FROM tasks t WHERE t.line_id = l.id) = 1
    AND (SELECT answers_needed FROM tasks t WHERE t.line_id = l.id) = 1 ORDER BY l.id LIMIT 1`)[0];
  const lineTask = sql(`SELECT * FROM tasks WHERE line_id = ${line.id}`)[0];
  await press(21, `a:${lineTask.id}:0`); take();
  const fin = sql(`SELECT status, final_text FROM lines WHERE id = ${line.id}`)[0];
  ok(fin.status === 'done' && fin.final_text.includes(JSON.parse(lineTask.choices)[0]), 'settling its last question writes the line\'s final text');
  console.log('     ', line.suggested, '→', fin.final_text);

  console.log('undo');
  const partOf = () => sql(`SELECT lines_done, questions_done, answers FROM parts WHERE project_id = 'sur-esrafil' AND part = '6'`)[0];
  const partBefore = partOf();
  const answers21 = sql('SELECT answers FROM users WHERE id = 21')[0].answers;
  await pressPhoto(21, `u:${lineTask.id}`); c = take();
  const reopened = sql(`SELECT l.status, l.final_text, t.status AS ts FROM lines l JOIN tasks t ON t.line_id = l.id WHERE l.id = ${line.id}`)[0];
  ok(reopened.status === 'open' && reopened.final_text === null && reopened.ts === 'open', 'undo takes the answer back and reopens the question and its line');
  const after = partOf();
  ok(after.lines_done === partBefore.lines_done - 1 && after.questions_done === partBefore.questions_done - 1 && after.answers === partBefore.answers - 1
     && sql('SELECT answers FROM users WHERE id = 21')[0].answers === answers21 - 1, 'and every count it moved goes back');
  const edit = c.find(x => x.method === 'editMessageCaption');
  ok(edit && edit.body.reply_markup.inline_keyboard.flat().some((b: any) => b.callback_data === `a:${lineTask.id}:0`)
     && !c.some(x => x.method === 'sendPhoto'), 'the same question gets its choices back, in place, and nothing new is sent');
  await pressPhoto(21, `a:${lineTask.id}:0`); c = take();
  ok(sql(`SELECT status FROM lines WHERE id = ${line.id}`)[0].status === 'done' && JSON.stringify(partOf()) === JSON.stringify(partBefore)
     && !c.some(x => x.method === 'sendPhoto'), 'answering again settles it once more, without bringing another question');
  await pressPhoto(21, `u:${lineTask.id}`); take();
  await pressPhoto(21, `u:${lineTask.id}`); c = take();
  ok(c.some(x => x.method === 'answerCallbackQuery' && x.body.text), 'undo with nothing to take back is refused politely');
  await say(21, '/next'); c = take();
  ok(lastPhoto(c), 'a question taken back and left unanswered does not stop the next one');

  await press(3, `u:${tt.id}`); c = take();
  ok(c.some(x => x.method === 'editMessageText') && taskIdOf(lastPhoto(c)) === tt.id, 'undo of a typed answer asks the question again below it');
  if (lt2) {
    await pressPhoto(MAINTAINER, `u:${lt2.id}`); take();
    st = sql(`SELECT status, known_answer FROM tasks WHERE id = ${lt2.id}`)[0];
    ok(st.status === 'disputed' && st.known_answer === null, "a maintainer's undo makes the question an ordinary one again, as the answers left decide");
  }

  console.log('daily');
  await say(5, '/daily');
  c = take();
  ok(c[0].body.reply_markup.inline_keyboard[0].length === 4, '/daily offers counts');
  await press(5, 'd:c:3'); take();
  await press(5, 'd:t:480'); take();
  let u5 = sql('SELECT daily_count, daily_minute, daily_sent_day FROM users WHERE id = 5')[0];
  ok(u5.daily_count === 3 && u5.daily_minute === 480, 'the daily setting is saved');
  sql('UPDATE users SET daily_sent_day = daily_sent_day - 1, daily_minute = 0 WHERE id = 5');
  await fetch(BASE + '/admin/daily', { method: 'POST', headers: { 'x-admin-secret': ADMIN } });
  c = take();
  ok(c.some(x => x.method === 'sendMessage' && x.body.chat_id === 5) && c.some(x => x.method === 'sendPhoto' && x.body.chat_id == 5),
     'the cron sends the batch greeting and a question');
  const r2 = await (await fetch(BASE + '/admin/daily', { method: 'POST', headers: { 'x-admin-secret': ADMIN } })).json() as any;
  ok(r2.sent === 0, 'and never twice the same day');
  for (let i = 0; i < 3; i++) {
    const p = lastPhoto(c); await press(5, `a:${taskIdOf(p)}:s`); c = take();   // skip works on every kind of question
  }
  ok(c.some(x => x.body.text?.includes('تمام شد')) && !c.some(x => x.method === 'sendPhoto'), 'the batch stops after N questions');

  console.log('blocking');
  const before5 = sql("SELECT COUNT(*) n FROM answers WHERE user_id = 5")[0].n;
  blocked.add(5);
  sql('UPDATE users SET daily_sent_day = daily_sent_day - 1 WHERE id = 5');
  await fetch(BASE + '/admin/daily', { method: 'POST', headers: { 'x-admin-secret': ADMIN } }); take();
  u5 = sql('SELECT daily_count FROM users WHERE id = 5')[0];
  ok(u5.daily_count === null, 'someone who blocked the bot is dropped from /daily');
  ok(before5 >= 4 && sql("SELECT COUNT(*) n FROM answers WHERE user_id = 5")[0].n === before5, 'their answers stay');

  console.log('parts');
  ok(sql(`SELECT COUNT(*) n FROM answers a JOIN tasks t ON t.id = a.task_id WHERE t.part <> '6' AND t.project_id = 'sur-esrafil'`)[0].n === 0,
     'every question so far came from the open issue 6, though issue 1 comes earlier in the book');
  let res = await fetch(`${BASE}/admin/parts/sur-esrafil/1?open=1`, { method: 'POST', headers: { 'x-admin-secret': ADMIN } });
  ok(res.ok && sql(`SELECT open FROM parts WHERE project_id = 'sur-esrafil' AND part = '1'`)[0].open === 1, 'a maintainer opens issue 1');
  // A newcomer gets a known-answer question one time in four, from anywhere in the book; skip past those.
  let t50: any;
  for (let i = 0; i < 8; i++) {
    await say(50, '/next'); c = take();
    t50 = sql(`SELECT part, known_answer FROM tasks WHERE id = ${taskIdOf(lastPhoto(c)!)}`)[0];
    if (t50.known_answer === null) break;
  }
  ok(t50.part === '1', 'and its questions are asked first, in reading order');
  await say(50, '/me'); c = take();
  ok(c[0].body.text.includes('شمارهٔ ۶') && c[0].body.text.includes('شمارهٔ ۱'), '/me shows progress per open issue');
  res = await fetch(`${BASE}/admin/parts/sur-esrafil/1?open=0`, { method: 'POST', headers: { 'x-admin-secret': ADMIN } });
  ok(res.ok, 'and closes it again');

  console.log('several books');
  sql(`UPDATE projects SET status = 'open' WHERE id = 'second'`);
  await say(41, '/start');
  c = take();
  const kb = c[0].reply_markup ?? c[0].body.reply_markup;
  ok(kb.inline_keyboard.length === 3 && kb.inline_keyboard[2][0].callback_data === 'p:*', 'with two books open: the list and "random"');
  await press(41, 'p:second'); c = take();
  let finished: Call | undefined;
  for (let i = 0; i < 40 && !finished; i++) {
    finished = c.find(x => x.method === 'sendMessage' && x.body.text?.includes('تمام شد'));
    const p = lastPhoto(c);
    if (finished || !p) break;
    await press(41, `a:${taskIdOf(p)}:s`); c = take();
  }
  ok(finished && finished.body.reply_markup.inline_keyboard[0][0].callback_data === 'p:sur-esrafil',
     'when a book runs out, the other open book is offered');

  console.log('write to us');
  await say(21, '/start contact'); c = take();
  ok(c.at(-1)!.body.text.includes('پیامتان را بنویسید'), "the site's button opens \"write to us\"");
  await say(21, 'روزنامهٔ «ایران» را هم بخوانیم'); c = take();
  const toUs = c.find(x => x.method === 'sendMessage' && Number(x.body.chat_id) === MAINTAINER)!;
  ok(toUs && toUs.body.text.includes('#u21') && toUs.body.text.includes('روزنامهٔ «ایران»') && c.at(-1)!.body.text.includes('رسید'),
     'the message reaches the maintainer, tagged with who wrote it, and the person is thanked');
  ok(sql('SELECT writing_to_us FROM users WHERE id = 21')[0].writing_to_us === 0, 'only the one message is passed on');
  await say(21, 'سلام دوباره'); c = take();
  ok(!c.some(x => Number(x.body.chat_id) === MAINTAINER), 'a later message is not passed on');
  await update({ message: { message_id: 2, chat: { id: MAINTAINER, type: 'private' }, from: { id: MAINTAINER },
    text: 'ممنون، حتماً', reply_to_message: { message_id: 1, chat: { id: MAINTAINER, type: 'private' }, text: toUs.body.text } } });
  c = take();
  ok(c.some(x => Number(x.body.chat_id) === 21 && x.body.text.includes('ممنون، حتماً')), "the maintainer's reply goes back to the person");
  await say(22, '/contact'); take();
  await update({ message: { message_id: 7, chat: { id: 22, type: 'private' }, from: { id: 22 }, photo: [{ file_id: 'scan', width: 9, height: 9 }] } });
  c = take();
  ok(c.some(x => x.method === 'copyMessage' && Number(x.body.chat_id) === MAINTAINER && Number(x.body.from_chat_id) === 22),
     'a photo or file is copied to the maintainer');
  await say(23, '/contact'); take(); await say(23, '/next'); take(); await say(23, 'این پیام نیست'); c = take();
  ok(!c.some(x => Number(x.body.chat_id) === MAINTAINER), 'any command cancels "write to us"');

  console.log('credits and progress');
  await say(1, '/name مریم'); take();
  await say(1, '/me'); c = take();
  ok(c[0].body.text.includes('مریم'), '/me shows the count and credits name');
  // The site's numbers are kept for ten minutes: a second visit gets the same count, with the same date.
  const v1 = await (await fetch(BASE + '/api/progress')).json() as any;
  await say(2, '/next'); take();
  const v2 = await (await fetch(BASE + '/api/progress')).json() as any;
  ok(v1.as_of && v1.as_of === v2.as_of, 'the site reuses its numbers for a while instead of counting on every visit');
  // The counts the bot kept as answers came in must equal a recount from the tables.
  const counts = () => [sql(`SELECT project_id, part, lines, lines_done, questions, questions_done, answers FROM parts ORDER BY project_id, part`),
    sql(`SELECT id, answers FROM users ORDER BY id`), sql(`SELECT id, people FROM projects ORDER BY id`)];
  const kept = counts();
  const rc = await fetch(BASE + '/admin/recount', { method: 'POST', headers: { 'x-admin-secret': ADMIN } });
  ok(rc.ok && JSON.stringify(kept) === JSON.stringify(counts()) && kept[0].some((r: any) => r.answers > 0 && r.questions_done > 0 && r.lines_done > 0)
     && kept[1].some((r: any) => r.answers > 0) && kept[2].some((r: any) => r.people > 0),
     'counts kept as answers come in (parts, each person, each book) match a recount');
  const prog = await (await fetch(BASE + '/api/progress')).json() as any;
  const se = prog.projects.find((p: any) => p.id === 'sur-esrafil');
  ok(se.parts.length === 1 && se.parts[0].part === '6' && se.parts[0].lines_done > 0, 'the site gets progress per open issue');
  ok(se.lines === onPages(['p11', 'p12', 'p53', 'p54', 'p55', 'p56']).length && se.lines_done > 0 && prog.credits.includes('مریم') && prog.as_of,
     'progress comes from the database, dated, with credits names only');
  console.log('     ', JSON.stringify(se));

  console.log('open answers');
  // One settled line stands in for p194's Turkish verse: kept out of Khana's data, so out of the open answers too.
  const keptOut = sql(`SELECT l.id, l.ref FROM tasks t JOIN lines l ON l.id = t.line_id
    WHERE t.project_id = 'sur-esrafil' AND t.status = 'done' AND t.result IS NOT NULL LIMIT 1`)[0];
  ok(sql(`SELECT COUNT(*) AS n FROM lines WHERE not_for_khana = 1`)[0].n === 0, 'the import marks no line as not for Khana when the book lists none');
  sqlDb.prepare(`UPDATE lines SET not_for_khana = 1 WHERE id = ?`).run(keptOut.id);
  // And one settled question becomes a choice between ک and گ, since the pages here have none settled.
  // Both changes are undone after these checks, so the exports further down see the import as it was.
  const gafTask = sql(`SELECT t.id, t.choices FROM tasks t JOIN lines l ON l.id = t.line_id
    WHERE t.project_id = 'sur-esrafil' AND t.status = 'done' AND l.not_for_khana = 0 LIMIT 1`)[0];
  sqlDb.prepare(`UPDATE tasks SET choices = '["نگاه","نکاه"]' WHERE id = ?`).run(gafTask.id);
  const openIdx = await (await admin('/admin/open')).json() as any;
  const seOpen = openIdx.books.find((b: any) => b.id === 'sur-esrafil');
  const settled = sql(`SELECT t.id, t.ref, t.result, t.choices, pg.split FROM tasks t JOIN lines l ON l.id = t.line_id JOIN pages pg ON pg.id = l.page_id
    WHERE t.project_id = 'sur-esrafil' AND t.status = 'done' AND l.not_for_khana = 0`);
  ok(seOpen && seOpen.questions === settled.length && settled.length > 0, 'every question people settled is published, nightly, with no hand step');
  const jl = (await (await fetch(BASE + seOpen.jsonl)).text()).trim().split('\n').map(l => JSON.parse(l));
  const machineOnly = sql(`SELECT l.final_text FROM lines l JOIN pages pg ON pg.id = l.page_id WHERE pg.project_id = 'sur-esrafil'
    AND l.status = 'done' AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.line_id = l.id) AND length(l.final_text) > 12 LIMIT 20`);
  const jlText = JSON.stringify(jl);
  ok(jl.length === settled.length && !jl.some((r: any) => 'choices' in r || 'readings' in r) && !machineOnly.some((r: any) => jlText.includes(r.final_text)),
     "only people's answers: no machine readings, no lines the machines settled alone");
  ok(!jl.some((r: any) => r.line === keptOut.ref), 'a line the book keeps out of Khana\'s data is not published');
  const gafRefs = new Set(settled.filter((t: any) => asksGaf(JSON.parse(t.choices))).map((t: any) => t.ref));
  ok(jl.every((r: any) => Boolean(r.gaf_by_people) === gafRefs.has(r.id)), `questions where people chose between ک and گ say so (${gafRefs.size} here)`);
  ok(gafRefs.size > 0 && jl.some((r: any) => r.gaf_by_people === true), 'and that mark reaches the published file');
  sqlDb.prepare(`UPDATE tasks SET choices = ? WHERE id = ?`).run(gafTask.choices, gafTask.id);
  sqlDb.prepare(`UPDATE lines SET not_for_khana = 0 WHERE id = ?`).run(keptOut.id);
  ok(jl.every((r: any) => r.split === 'train' || r.split === 'test')
     && jl.filter((r: any) => r.split === 'test').length === settled.filter((t: any) => t.split === 'test').length, 'each answer says whether it is held out');
  const zipRes = await fetch(BASE + seOpen.zip);
  const zipBuf = Buffer.from(await zipRes.arrayBuffer());
  const zipDir = join(TMP, 'unzipped');
  mkdirSync(zipDir, { recursive: true });
  writeFileSync(join(zipDir, 'a.zip'), zipBuf);
  const { execFileSync } = await import('node:child_process');
  execFileSync('unzip', ['-q', '-o', join(zipDir, 'a.zip'), '-d', zipDir]);
  const zTrain = readFileSync(join(zipDir, 'train.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  const zTest = readFileSync(join(zipDir, 'test.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  ok(zipRes.ok && existsSync(join(zipDir, 'LICENSE')) && readFileSync(join(zipDir, 'README.md'), 'utf8').includes('do not')
     && zTrain.every((r: any) => r.split === 'train' && (!r.image || r.image.startsWith('images/train/')))
     && zTest.every((r: any) => r.split === 'test' && (!r.image || r.image.startsWith('images/test/')))
     && [...zTrain, ...zTest].filter((r: any) => r.image).every((r: any) => statSync(join(zipDir, r.image)).size > 500),
     'the zip opens, with its licence and card, every image in it, held-out answers kept apart');
  const idx = await (await fetch(BASE + '/open/index.json')).json() as any;
  ok(idx.fresh.length > 0 && idx.fresh.every((f: any) => f.text && f.answer), 'the page gets the lines people settled lately');
  const qImg = await fetch(`${BASE}/open/q/${idx.fresh[0].task}.jpg`);
  const openTask = sql(`SELECT id FROM tasks WHERE status = 'open' AND image_key IS NOT NULL LIMIT 1`)[0].id;
  ok(qImg.ok && (await qImg.arrayBuffer()).byteLength > 1000 && (await fetch(`${BASE}/open/q/${openTask}.jpg`)).status === 404,
     'a settled question\'s image is public; an open one\'s is not');
  ok((await fetch(BASE + '/open/..%2Fkomak-khan.sqlite')).status === 404 && (await fetch(BASE + '/open/sur-esrafil/p53/x.jpg')).status === 404
     && (await admin('/admin/images/open%2Fsur-esrafil-answers.zip', 'x', 'PUT')).status === 400, 'nothing else can be reached, and nothing put under open/ by hand');

  console.log('open dataset');
  const { exportDataset } = await import('../../export/dataset.ts');
  let noCard = '';
  try { await exportDataset('second', { remote: false }); } catch (e) { noCard = (e as Error).message; }
  ok(noCard.includes('card'), 'no dataset is written without a dataset card');
  const ds = await exportDataset('sur-esrafil', { remote: false, version: 'sim' });
  const rows = (split: string) => readFileSync(join(ds.out, split, 'lines.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  const train = rows('train'), test = rows('test');
  ok(train.length > 0 && test.length > 0 && train.every(r => r.part !== '6') && test.every(r => r.part === '6'),
     'held-out issue 6 is only in test/');
  ok(test.every(r => r.use === 'evaluation only, do not train on it') && existsSync(join(ds.out, 'test', 'EVALUATION-ONLY.txt')),
     'and test/ is labelled evaluation only');
  const fields = new Set([...train, ...test].flatMap(r => Object.keys(r)));
  const allowed = new Set(['image', 'line', 'page', 'part', 'people', 'readings', 'settled_by', 'text', 'use', 'by_fable', 'gaf_by_fable', 'gaf_by_people', 'people_agreed', 'weight', 'typed', 'closed', 'machine_rules', 'questions']);
  ok(['image', 'line', 'readings', 'settled_by', 'text'].every(f => fields.has(f)) && [...fields].every(f => allowed.has(f)),
     'rows hold the line, its text, how it was settled and the readings: no ids, no answers');
  ok(test.some(r => r.settled_by === 'people' && r.people >= 1) && test.some(r => r.settled_by === 'machines'),
     'each line says whether machines or how many people settled it');
  const imgs = ['train', 'test'].flatMap(sp => readdirSync(join(ds.out, sp, 'images')));
  ok(imgs.length === train.length + test.length && imgs.every(f => /^p\d+-[m\d]+\.jpg$/.test(f)), 'only line images, one per row');
  ok(readFileSync(join(ds.out, 'contributors.txt'), 'utf8').trim() === 'مریم', 'contributors are only the names people gave');
  ok(readFileSync(join(ds.out, 'README.md'), 'utf8').startsWith('---\nlicense: cc0-1.0') && existsSync(join(ds.out, 'LICENSE')),
     'the card says CC0, and the licence is there');
  let again = '';
  try { await exportDataset('sur-esrafil', { remote: false, version: 'sim' }); } catch (e) { again = (e as Error).message; }
  ok(again.includes('never rewritten'), 'a finished version is never rewritten');

  console.log('backups');
  const backup = await admin('/admin/backup', undefined, 'GET');
  const saved = new Uint8Array(await backup.arrayBuffer());
  ok(backup.ok && Buffer.from(saved.subarray(0, 15)).toString() === 'SQLite format 3', 'a maintainer can download a copy of the database');
  const before = sql('SELECT COUNT(*) n FROM answers')[0].n;
  sql(`DELETE FROM answers WHERE user_id = 2`);
  let res2 = await admin('/admin/restore', saved);
  ok(res2.status === 404 && sql('SELECT COUNT(*) n FROM answers')[0].n < before, 'restoring needs ?really=1');
  sqlDb.close();   // the server swaps the file; look at the new one afterwards
  res2 = await admin('/admin/restore?really=1', saved);
  sqlDb = openDb();
  const restored = await res2.json() as any;
  ok(res2.ok && restored.answers === before, 'and brings the database back as it was in the copy');
  await say(2, '/me'); c = take();
  ok(c[0].body.text.includes('مریم'), 'the bot goes on with the restored database at once');
  ok(readdirSync(join(DATA, 'backups')).some(f => f.startsWith('before-restore-')), 'the database as it was before is kept');

  console.log('reads');
  // A busy day: 400 more people, and one keen volunteer among them who has answered (or skipped) everything.
  // Everyone has seen the known-answer questions; other questions close after two or three answers.
  const nTasks = sql('SELECT COUNT(*) n FROM tasks')[0].n;
  sql(`WITH RECURSIVE u(id) AS (SELECT 100000 UNION ALL SELECT id + 1 FROM u WHERE id < 100399)
       INSERT INTO users (id, answers) SELECT id, ${nTasks} FROM u`);
  sql(`INSERT INTO answers (task_id, user_id, answer, answered_at) SELECT t.id, u.id, 'x', 0 FROM tasks t, users u
       WHERE u.id >= 100000 AND (t.known_answer IS NOT NULL OR u.id = 100000)`);
  sql(`UPDATE users SET credits_name = 'n' || id WHERE id BETWEEN 100000 AND 100299`);
  sql(`UPDATE answers SET answer = '' WHERE user_id = 100000 AND task_id = (SELECT MIN(task_id) FROM answers WHERE user_id = 100000)`);
  sql('ANALYZE');   // so the planner sees tables of this size, as it will on the real database
  sql(`DELETE FROM site_cache`);
  await (await fetch(BASE + '/api/progress')).json();
  for (const who of [100000, 51]) {
    await say(who, '/next'); c = take();
    const q = lastPhoto(c);
    if (q) await press(who, q.body.reply_markup.inline_keyboard[0][0].callback_data);
    await say(who, '/me');
  }
  await admin('/admin/daily');
  take();
  await new Promise(r => setTimeout(r, 300));   // let the last log lines arrive
  ok(sql('SELECT COUNT(*) n FROM answers')[0].n > nTasks, 'the database now holds a busy day');
  const bad = devLog.match(/BAD PLAN.*/g) ?? [];
  ok(bad.length === 0, `no query reads a whole big table, counts one, or sorts one${bad.length ? ':\n' + bad.join('\n') : ''}`);
  const slow = devLog.match(/SLOW QUERY.*/g) ?? [];
  ok(slow.length === 0, `no query is slow${slow.length ? ':\n' + slow.join('\n') : ''}`);

  console.log(`\nall ${checks} checks passed`);
} catch (e) {
  await new Promise(r => setTimeout(r, 500));
  writeFileSync(join(process.env.SIM_LOG_DIR ?? tmpdir(), 'komak-sim-server.log'), devLog);
  console.log(devLog.split('\n').filter(l => /ERROR|Error|BAD PLAN|SLOW/.test(l)).slice(-20).join('\n'));
  console.error('\nFAILED:', e);
  process.exitCode = 1;
} finally {
  cleanup();
  process.exit(process.exitCode ?? 0);
}
