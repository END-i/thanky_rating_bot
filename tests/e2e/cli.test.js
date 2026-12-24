// Скрипти як справжні команди: npm run setup — з підставним Telegram, npm run secrets — з підставним npx (Cloudflare не чіпаємо).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;
// скрипти читають справжній .env, але Node не перезаписує змінні, передані явно: TELEGRAM_API і PATH тут завжди підставні,
// тож справжній Telegram і Cloudflare тести не чіпають
const SECRET = 'cli-secret-1234567890';

/** Запустити npm-скрипт і дочекатися: код виходу й увесь вивід. */
function run(script, env) {
  return new Promise((resolve) => {
    const child = spawn('npm', ['run', '--silent', script], { cwd: ROOT, env: { ...process.env, ...env } });
    let out = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { out += c; });
    child.on('exit', (code) => resolve({ code, out }));
  });
}

const calls = [];
let failMethod = '';
const telegram = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const method = req.url.split('/').at(-1);
    calls.push({ method, token: req.url.split('/')[1], params: JSON.parse(body) });
    res.setHeader('content-type', 'application/json');
    if (method === failMethod) return res.end('{"ok":false,"description":"Unauthorized"}');
    res.end(JSON.stringify({ ok: true, result: method === 'getMe' ? { username: 'thanks_bot', can_read_all_group_messages: true } : true }));
  });
});

const bin = mkdtempSync(join(tmpdir(), 'thanks-bot-bin-'));
const received = join(bin, 'stdin.json');

before(async () => {
  await new Promise((resolve) => telegram.listen(0, '127.0.0.1', resolve));
  // підставний npx: записує, що йому передали, і виходить з кодом FAKE_NPX_EXIT
  writeFileSync(join(bin, 'npx'), `#!/bin/sh\necho "$@" > "${bin}/args"\ncat > "${received}"\nexit \${FAKE_NPX_EXIT:-0}\n`);
  chmodSync(join(bin, 'npx'), 0o755);
});
after(() => {
  telegram.close();
  rmSync(bin, { recursive: true, force: true });
});

const setupEnv = () => ({
  BOT_TOKEN: '42:cli', WEBHOOK_SECRET: SECRET, WORKER_URL: 'https://thanks-bot.example.workers.dev',
  TELEGRAM_API: `http://127.0.0.1:${telegram.address().port}`,
});

test('npm run setup: getMe, вебхук із секретом на /webhook, команди в групах і в особистому; код виходу 0', async () => {
  calls.length = 0;
  const { code, out } = await run('setup', setupEnv());
  assert.equal(code, 0, out);
  assert.deepEqual(calls.map((c) => c.method), ['getMe', 'setWebhook', 'setMyCommands', 'setMyCommands']);
  assert.ok(calls.every((c) => c.token === 'bot42:cli'));
  assert.equal(calls[1].params.url, 'https://thanks-bot.example.workers.dev/webhook');
  assert.equal(calls[1].params.secret_token, SECRET);
  assert.match(out, /Готово: @thanks_bot/);
  assert.doesNotMatch(out, /setprivacy/, 'режим приватності вже вимкнено');
});

test('npm run setup: Telegram відмовив чи секрет поганий — ненульовий код і зрозуміла причина', async () => {
  failMethod = 'setWebhook';
  const refused = await run('setup', setupEnv());
  failMethod = '';
  assert.notEqual(refused.code, 0);
  assert.match(refused.out, /setWebhook: Unauthorized/);
  const bad = await run('setup', { ...setupEnv(), WEBHOOK_SECRET: 'short' });
  assert.notEqual(bad.code, 0);
  assert.match(bad.out, /WEBHOOK_SECRET: 16–256 символів/);
});

test('npm run secrets: у `wrangler secret bulk` іде JSON лише з BOT_TOKEN і WEBHOOK_SECRET; код виходу — як у wrangler', async () => {
  const env = { PATH: `${bin}:${process.env.PATH}`, BOT_TOKEN: '42:cli', WEBHOOK_SECRET: SECRET, WORKER_URL: 'https://x' };
  const ok = await run('secrets', env);
  assert.equal(ok.code, 0, ok.out);
  assert.equal(readFileSync(join(bin, 'args'), 'utf8').trim(), 'wrangler secret bulk');
  assert.deepEqual(JSON.parse(readFileSync(received, 'utf8')), { BOT_TOKEN: '42:cli', WEBHOOK_SECRET: SECRET });
  const failed = await run('secrets', { ...env, FAKE_NPX_EXIT: '3' });
  assert.equal(failed.code, 3);
});

test('npm run secrets: порожній токен — помилка до виклику wrangler', async () => {
  rmSync(received, { force: true });
  const { code, out } = await run('secrets', { PATH: `${bin}:${process.env.PATH}`, BOT_TOKEN: '', WEBHOOK_SECRET: SECRET });
  assert.notEqual(code, 0);
  assert.match(out, /У \.env порожньо: BOT_TOKEN/);
  assert.equal(existsSync(received), false, 'wrangler не викликали');
});
