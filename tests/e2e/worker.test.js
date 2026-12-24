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

test('Worker у wrangler dev: чужий секрет — 401, подяка — повідомлення про бали через Bot API, /top — рейтинг з бази D1', async () => {
  assert.equal((await send(msg(OLYA, '/top'), 'wrong-secret-123456789')).status, 401);
  assert.equal(calls.length, 0);

  const answer = msg(OLYA, 'Перезавантаж роутер');
  assert.deepEqual(await send(msg(TARAS, 'дякую, допомогло!', { reply_to_message: answer })), { status: 200, body: 'thanked' });
  assert.equal(calls.length, 1, 'одне повідомлення, без реакції');
  assert.equal(calls[0].method, 'sendMessage');
  assert.equal(calls[0].token, 'bot123:e2e');
  assert.equal(calls[0].params.text, '🙏 Тарас → <b>Оля</b>: +1 бал\nРазом 1 бал, місце в чаті — 1');
  const before = calls.length;

  assert.equal((await send(msg(TARAS, 'ще раз дякую', { reply_to_message: answer }))).body, 'repeat');
  assert.equal((await send(msg(OLYA, 'дякую собі', { reply_to_message: answer }))).body, 'ignored');
  assert.equal(calls.length, before, 'повтор і подяка собі — без повідомлення');

  assert.equal((await send(msg(TARAS, '/top@thanks_bot'))).body, 'top');
  assert.equal(lastText(), '🏆 <b>Найкорисніші в чаті</b>\n\n🥇 Оля — 1 бал');
});

const post = (path, body, init = {}) => fetch(`http://127.0.0.1:${PORT}${path}`, { method: 'POST', body, ...init });

test('Worker у wrangler dev: HTTP — головна 200, інші адреси 404, GET на вебхук 405, не JSON 400', async () => {
  const home = await fetch(`http://127.0.0.1:${PORT}/`);
  assert.equal(home.status, 200);
  assert.equal(await home.text(), 'thanks-bot працює');
  assert.equal((await fetch(`http://127.0.0.1:${PORT}/admin`)).status, 404);
  assert.equal((await fetch(`http://127.0.0.1:${PORT}/webhook`)).status, 405);
  assert.equal((await post('/webhook', '{oops', { headers: { 'x-telegram-bot-api-secret-token': SECRET } })).status, 400);
  assert.equal((await post('/webhook', '{}')).status, 401, 'без секрету');
});

test('Worker у wrangler dev: доба — за Києвом і в workerd: 23:30 і 00:30 — дві подяки, 23:30 і 23:50 — одна', async () => {
  const chat = { id: -200, type: 'supergroup' };
  const at = (h, m) => Date.UTC(2026, 11, 24, h, m) / 1000; // Київ = UTC+2 узимку
  const answer = msg(OLYA, 'Ось', { chat });
  assert.equal((await send(msg(TARAS, 'дякую', { chat, reply_to_message: answer, date: at(21, 30) }))).body, 'thanked'); // 23:30
  assert.equal((await send(msg(TARAS, 'дякую', { chat, reply_to_message: answer, date: at(21, 50) }))).body, 'repeat'); // 23:50
  assert.equal((await send(msg(TARAS, 'дякую', { chat, reply_to_message: answer, date: at(22, 30) }))).body, 'thanked'); // 00:30
});

test('Worker у wrangler dev: справжня D1 — нове ім\'я замінює старе, /top 30 — лише свіжі подяки, рейтинг — у ту саму тему форуму', async () => {
  const chat = { id: -300, type: 'supergroup', is_forum: true };
  const now = Math.floor(Date.now() / 1000);
  const topic = { is_topic_message: true, message_thread_id: 7 };
  await send(msg(TARAS, 'дякую', { chat, date: now - 40 * 86400, reply_to_message: msg(user(3, 'Іра'), 'стара', { chat }) }));
  await send(msg(TARAS, 'дякую', { chat, ...topic, reply_to_message: msg(user(4, 'Ян'), 'нова', { chat, ...topic }) }));
  await send(msg(OLYA, 'дякую', { chat, reply_to_message: msg(user(4, 'Ян Коваль'), 'ще', { chat }) }));
  await send(msg(OLYA, '/top 30', { chat, ...topic }));
  const top = calls.filter((c) => c.method === 'sendMessage').at(-1).params;
  assert.equal(top.text, '🏆 <b>Найкорисніші в чаті за 30 днів</b>\n\n🥇 Ян Коваль — 2 бали');
  assert.equal(top.message_thread_id, 7);
  await send(msg(OLYA, '/top', { chat }));
  assert.equal(lastText(), '🏆 <b>Найкорисніші в чаті</b>\n\n🥇 Ян Коваль — 2 бали\n🥈 Іра — 1 бал');
});

test('Worker у wrangler dev: група стала супергрупою — подяки переходять (batch у справжній D1), дубль за той самий день не ламає', async () => {
  const old = { id: -400, type: 'group' }, fresh = { id: -1000400, type: 'supergroup' };
  const date = Date.UTC(2026, 11, 20, 10) / 1000;
  await send(msg(TARAS, 'дякую', { chat: old, date, reply_to_message: msg(OLYA, 'a', { chat: old }) }));
  await send(msg(TARAS, 'дякую', { chat: fresh, date, reply_to_message: msg(OLYA, 'b', { chat: fresh }) })); // уже є в новій
  await send(msg(OLYA, 'дякую', { chat: old, date, reply_to_message: msg(TARAS, 'c', { chat: old }) }));
  assert.equal((await send(msg(OLYA, undefined, { chat: old, migrate_to_chat_id: fresh.id }))).body, 'migrated');
  assert.equal((await send(msg(OLYA, undefined, { chat: fresh, migrate_from_chat_id: old.id }))).body, 'migrated');
  await send(msg(OLYA, '/top', { chat: fresh }));
  assert.equal(lastText(), '🏆 <b>Найкорисніші в чаті</b>\n\n🥇 Оля — 1 бал\n🥈 Тарас — 1 бал');
  await send(msg(OLYA, '/top', { chat: old }));
  assert.match(lastText(), /^Балів ще немає/);
});

test('Worker у wrangler dev: бота додали в групу — привітання з довідкою', async () => {
  const chat = { id: -500, type: 'group' };
  assert.equal((await send(msg(OLYA, undefined, { chat, new_chat_members: [{ id: 99, is_bot: true, first_name: 'Бот', username: 'thanks_bot' }] }))).body, 'welcome');
  assert.match(lastText(), /^👋 Бот рахує подяки/);
});

test('Worker у wrangler dev: після перезапуску подяки на місці — вони в базі, а не в пам\'яті', async () => {
  await stopWorker();
  await startWorker();
  await send(msg(OLYA, '/me'));
  assert.equal(lastText(), 'Оля: 1 бал, місце в чаті — 1. Подяк від вас іншим — 0.');
  await send(msg(TARAS, '/me', { chat: { id: -200, type: 'supergroup' } }));
  assert.equal(lastText(), 'Тарас: балів поки немає. Подяк від вас іншим — 2.');
});
