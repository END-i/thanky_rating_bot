import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, setupCalls, COMMANDS } from '../scripts/setup.mjs';

const SECRET = 'abcdefghijklmnop';

test('налаштування: вебхук на /webhook із секретом, лише повідомлення, старі оновлення відкинуто; команди — у групах і в особистому', () => {
  const [[webhook, params], [cmd1, groups], [cmd2, all]] = setupCalls({ workerUrl: 'https://thanks-bot.x.workers.dev/', secret: SECRET });
  assert.equal(webhook, 'setWebhook');
  assert.deepEqual(params, { url: 'https://thanks-bot.x.workers.dev/webhook', secret_token: SECRET, allowed_updates: ['message'], drop_pending_updates: true });
  assert.equal(cmd1, 'setMyCommands');
  assert.deepEqual(groups, { commands: COMMANDS, scope: { type: 'all_group_chats' } });
  assert.equal(cmd2, 'setMyCommands');
  assert.deepEqual(all, { commands: COMMANDS });
  assert.deepEqual(COMMANDS.map((c) => c.command), ['top', 'me', 'help']);
});

test('налаштування: адреса лише https, секрет — як вимагає Telegram (16–256 символів A–Z a–z 0–9 _ -)', () => {
  assert.throws(() => setupCalls({ workerUrl: 'http://x', secret: SECRET }), /https/);
  assert.throws(() => setupCalls({ secret: SECRET }), /https/);
  assert.throws(() => setupCalls({ workerUrl: 'https://x', secret: 'short' }), /WEBHOOK_SECRET/);
  assert.throws(() => setupCalls({ workerUrl: 'https://x', secret: 'з пробілом і кирилицею!!' }), /WEBHOOK_SECRET/);
  assert.throws(() => setupCalls({ workerUrl: 'https://x' }), /WEBHOOK_SECRET/);
});

function fakeApi(me) {
  const calls = [], urls = [];
  const fetchImpl = async (url, init) => {
    const method = url.split('/').at(-1);
    calls.push(method);
    urls.push(url);
    if (method === 'setMyCommands' && JSON.parse(init.body).scope === undefined && me.failCommands) return { json: async () => ({ ok: false, description: 'Too Many Requests' }) };
    return { json: async () => ({ ok: true, result: method === 'getMe' ? me : true }) };
  };
  return { calls, urls, fetchImpl };
}

test('налаштування: перевіряє бота, ставить вебхук і команди; нагадує вимкнути режим приватності, якщо він увімкнений', async () => {
  const env = { BOT_TOKEN: 't', WORKER_URL: 'https://w.dev', WEBHOOK_SECRET: SECRET };
  const log = [];
  const { calls, urls, fetchImpl } = fakeApi({ username: 'thanks_bot', can_read_all_group_messages: false });
  assert.equal((await setup(env, fetchImpl, (l) => log.push(l))).username, 'thanks_bot');
  assert.deepEqual(calls, ['getMe', 'setWebhook', 'setMyCommands', 'setMyCommands']);
  assert.match(log[0], /@thanks_bot → https:\/\/w\.dev\/webhook/);
  assert.match(log[1], /setprivacy → Disable/);
  assert.match(log[2], /"BOT_USERNAME": "thanks_bot"/);

  assert.equal(urls.at(0), 'https://api.telegram.org/bott/getMe');
  const viaTest = fakeApi({ username: 'b', can_read_all_group_messages: true });
  await setup({ ...env, TELEGRAM_API: 'http://127.0.0.1:1' }, viaTest.fetchImpl, () => {});
  assert.equal(viaTest.urls[0], 'http://127.0.0.1:1/bott/getMe', 'TELEGRAM_API — підставний Telegram для тестів');

  const quiet = [];
  await setup(env, fakeApi({ username: 'b', can_read_all_group_messages: true }).fetchImpl, (l) => quiet.push(l));
  assert.equal(quiet.length, 2, 'режим приватності вже вимкнено — без нагадування');
});

test('налаштування: без токена чи з помилкою Telegram — зупиняється з поясненням', async () => {
  await assert.rejects(setup({}), /BOT_TOKEN/);
  const env = { BOT_TOKEN: 't', WORKER_URL: 'https://w.dev', WEBHOOK_SECRET: SECRET };
  await assert.rejects(setup(env, fakeApi({ username: 'b', failCommands: true }).fetchImpl, () => {}), /setMyCommands: Too Many Requests/);
});
