// Справжній Worker у wrangler dev (workerd + локальна D1 з міграціями) і підставний Telegram на localhost.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;
const SECRET = 'e2e-secret-1234567890';
const PORT = 8790 + Math.floor(Math.random() * 100);
const persist = mkdtempSync(join(tmpdir(), 'thanks-bot-'));
const env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', NO_COLOR: '1' };
// сам wrangler, не npx: на Linux npx не передає сигнал далі, і workerd лишається жити
const WRANGLER = join(ROOT, 'node_modules', '.bin', 'wrangler');

/** Підставний Telegram: запам'ятовує кожен виклик Bot API. */
const calls = [];
const telegram = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    calls.push({ method: req.url.split('/').at(-1), token: req.url.split('/')[1], params: JSON.parse(body) });
    res.setHeader('content-type', 'application/json');
    res.end('{"ok":true,"result":true}');
  });
});

let worker;
async function startWorker() {
  const vars = [`TELEGRAM_API:http://127.0.0.1:${telegram.address().port}`, 'BOT_TOKEN:123:e2e', `WEBHOOK_SECRET:${SECRET}`, 'BOT_USERNAME:thanks_bot'];
  // окрема група процесів: зупиняємо wrangler разом з workerd і esbuild
  worker = spawn(WRANGLER, ['dev', '--local', '--port', String(PORT), '--persist-to', persist, ...vars.flatMap((v) => ['--var', v])], { cwd: ROOT, env, detached: true });
  await new Promise((resolve, reject) => {
    let log = '';
    const timer = setTimeout(() => reject(new Error(`wrangler dev не стартував:\n${log}`)), 60_000);
    const onData = (chunk) => {
      log += chunk;
      if (/Ready on/.test(log)) { clearTimeout(timer); resolve(); }
    };
    worker.stdout.on('data', onData);
    worker.stderr.on('data', onData);
    worker.on('exit', (code) => reject(new Error(`wrangler dev вийшов з кодом ${code}:\n${log}`)));
  });
}
async function stopWorker() {
  if (worker.exitCode !== null || worker.signalCode !== null) return;
  const exited = new Promise((resolve) => worker.once('exit', resolve));
  const killGroup = (signal) => { try { process.kill(-worker.pid, signal); } catch { /* група вже завершилась */ } };
  killGroup('SIGINT');
  const force = setTimeout(() => killGroup('SIGKILL'), 10_000);
  await exited;
  clearTimeout(force);
}

let nextId = 1;
const user = (id, first_name) => ({ id, is_bot: false, first_name });
const OLYA = user(1, 'Оля'), TARAS = user(2, 'Тарас');
const CHAT = { id: -100500, type: 'supergroup', title: 'Чат' };
const msg = (from, text, extra = {}) => ({ message_id: nextId++, from, chat: CHAT, date: Math.floor(Date.now() / 1000), text, ...extra });

const send = async (message, secret = SECRET) => {
  const response = await fetch(`http://127.0.0.1:${PORT}/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
    body: JSON.stringify({ update_id: nextId++, message }),
  });
  return { status: response.status, body: await response.text() };
};
const lastText = () => calls.filter((c) => c.method === 'sendMessage').at(-1)?.params.text;

before(async () => {
  await new Promise((resolve) => telegram.listen(0, '127.0.0.1', resolve));
  execFileSync(WRANGLER, ['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', persist], { cwd: ROOT, env, stdio: 'pipe', timeout: 120_000 });
  await startWorker();
});

after(async () => {
  if (worker) await stopWorker();
  telegram.close();
  rmSync(persist, { recursive: true, force: true });
});

test('Worker у wrangler dev: чужий секрет — 401, подяка — реакція через Bot API, /top — рейтинг з бази D1', async () => {
  assert.equal((await send(msg(OLYA, '/top'), 'wrong-secret-123456789')).status, 401);
  assert.equal(calls.length, 0);

  const answer = msg(OLYA, 'Перезавантаж роутер');
  assert.deepEqual(await send(msg(TARAS, 'дякую, допомогло!', { reply_to_message: answer })), { status: 200, body: 'thanked' });
  assert.equal(calls[0].method, 'setMessageReaction');
  assert.equal(calls[0].token, 'bot123:e2e');
  assert.deepEqual(calls[0].params.reaction, [{ type: 'emoji', emoji: '👍' }]);

  assert.equal((await send(msg(TARAS, 'ще раз дякую', { reply_to_message: answer }))).body, 'repeat');
  assert.equal((await send(msg(OLYA, 'дякую собі', { reply_to_message: answer }))).body, 'ignored');

  assert.equal((await send(msg(TARAS, '/top@thanks_bot'))).body, 'top');
  assert.equal(lastText(), '🏆 <b>Найкорисніші в чаті</b>\n\n🥇 Оля — 1 подяка');
});

test('Worker у wrangler dev: після перезапуску подяки на місці — вони в базі, а не в пам\'яті', async () => {
  await stopWorker();
  await startWorker();
  await send(msg(OLYA, '/me'));
  assert.equal(lastText(), 'Оля: 1 подяка, 1-е місце в чаті. Подяк від вас іншим — 0.');
});
