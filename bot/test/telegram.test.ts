import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { Telegram, TelegramError } from '../src/telegram.ts';

/** A fake Telegram whose first `drop` requests lose their connection, like the resets seen from Railway. */
async function fake(drop: number, reply: object): Promise<{ server: Server; url: string; seen: () => number }> {
  let n = 0;
  const server = createServer((req, res) => {
    n++;
    req.resume();
    if (n <= drop) { req.socket.destroy(); return; }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(reply));
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as { port: number };
  return { server, url: `http://127.0.0.1:${port}`, seen: () => n };
}

test('a call that lost its connection is tried again', async () => {
  const f = await fake(2, { ok: true, result: { message_id: 7 } });
  try {
    const m = await new Telegram('t', f.url).send(1, 'سلام');
    assert.equal(m.message_id, 7);
    assert.equal(f.seen(), 3);
  } finally { f.server.close(); }
});

test('after three lost connections the error comes through', async () => {
  const f = await fake(3, { ok: true, result: {} });
  try {
    await assert.rejects(new Telegram('t', f.url).send(1, 'سلام'), TypeError);
    assert.equal(f.seen(), 3);
  } finally { f.server.close(); }
});

test("Telegram's own refusal is not tried again", async () => {
  const f = await fake(0, { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' });
  try {
    await assert.rejects(new Telegram('t', f.url).send(1, 'سلام'), (e: TelegramError) => e.blocked);
    assert.equal(f.seen(), 1);
  } finally { f.server.close(); }
});
