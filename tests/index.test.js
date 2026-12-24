import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testDb } from './d1.js';
import worker, { telegramClient, sameSecret } from '../src/index.js';

const SECRET = 'secret-1234567890';
const env = () => ({ DB: testDb(), BOT_TOKEN: '123:abc', WEBHOOK_SECRET: SECRET, BOT_USERNAME: 'thanks_bot', TELEGRAM_API: 'http://tg.test' });

/** Підставний Telegram: запам'ятовує виклики й відповідає ok. */
function fakeTelegram(reply = () => ({ ok: true, result: true })) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const data = reply(url);
    return { status: 200, json: async () => (data instanceof Error ? Promise.reject(data) : data) };
  };
  return { calls, fetchImpl };
}

const post = (body, secret = SECRET, path = '/webhook') => new Request(`https://bot.test${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(secret ? { 'x-telegram-bot-api-secret-token': secret } : {}) },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

const update = (text) => ({
  update_id: 1,
  message: { message_id: 2, date: 1_800_000_000, chat: { id: -1, type: 'supergroup' }, from: { id: 1, is_bot: false, first_name: 'Оля' }, text },
});

test('вебхук: команда від Telegram з правильним секретом — відповідь у чат через Bot API', async () => {
  const { calls, fetchImpl } = fakeTelegram();
  const response = await worker.fetch(post(update('/top')), env(), {}, fetchImpl);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'top');
  assert.equal(calls[0].url, 'http://tg.test/bot123:abc/sendMessage');
  assert.equal(calls[0].body.chat_id, -1);
});

test('вебхук: без секрету чи з чужим — 401, бот нічого не робить', async () => {
  const { calls, fetchImpl } = fakeTelegram();
  assert.equal((await worker.fetch(post(update('/top'), null), env(), {}, fetchImpl)).status, 401);
  assert.equal((await worker.fetch(post(update('/top'), 'secret-1234567899'), env(), {}, fetchImpl)).status, 401);
  assert.equal((await worker.fetch(post(update('/top'), 'short'), env(), {}, fetchImpl)).status, 401);
  assert.equal(calls.length, 0);
});

test('вебхук: не налаштовано (немає секрету чи токена) — 500; не JSON — 400; GET — 405; інші адреси — 404', async () => {
  assert.equal((await worker.fetch(post(update('/top')), { ...env(), WEBHOOK_SECRET: '' })).status, 500);
  assert.equal((await worker.fetch(post(update('/top')), { ...env(), BOT_TOKEN: '' })).status, 500);
  assert.equal((await worker.fetch(post('{oops'), env())).status, 400);
  assert.equal((await worker.fetch(new Request('https://bot.test/webhook'), env())).status, 405);
  const home = await worker.fetch(new Request('https://bot.test/'), env());
  assert.equal(home.status, 200);
  assert.match(await home.text(), /працює/);
  assert.equal((await worker.fetch(new Request('https://bot.test/admin'), env())).status, 404);
});

test('вебхук: помилка під час обробки — все одно 200 (інакше Telegram повторює те саме оновлення без кінця), помилка — в журнал', async (t) => {
  const errors = t.mock.method(console, 'error', () => {});
  const broken = { ...env(), DB: { prepare: () => { throw new Error('D1 впала'); } } };
  const response = await worker.fetch(post(update('/top')), broken, {}, fakeTelegram().fetchImpl);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'error');
  assert.match(errors.mock.calls[0].arguments[0], /Оновлення 1: Error: D1 впала/);
  await worker.fetch(post('null'), env());
  assert.match(errors.mock.calls[1].arguments[0], /Оновлення undefined: TypeError/);
  await worker.fetch(post(update('/top')), { ...env(), DB: { prepare: () => { throw 'рядок замість Error'; } } });
  assert.equal(errors.mock.calls[2].arguments[0], 'Оновлення 1: рядок замість Error');
});

test('Bot API: помилку Telegram пише в журнал і не кидає; адреса за замовчуванням — api.telegram.org', async (t) => {
  const errors = t.mock.method(console, 'error', () => {});
  const { calls, fetchImpl } = fakeTelegram((url) => (url.endsWith('/bad') ? { ok: false, description: 'Bad Request: chat not found' } : new Error('not json')));
  const call = telegramClient({ BOT_TOKEN: 't' }, fetchImpl);
  assert.equal((await call('bad', { a: 1 })).ok, false);
  assert.equal((await call('html', {})).description, 'HTTP 200');
  assert.equal(calls[0].url, 'https://api.telegram.org/bott/bad');
  assert.deepEqual(errors.mock.calls.map((c) => c.arguments[0]), ['Telegram bad: Bad Request: chat not found', 'Telegram html: HTTP 200']);
});

test('секрет порівнюється повністю й однаково довго', () => {
  assert.equal(sameSecret('abc', 'abc'), true);
  assert.equal(sameSecret('abc', 'abd'), false);
  assert.equal(sameSecret('abc', 'abcd'), false);
  assert.equal(sameSecret(null, 'abc'), false);
  assert.equal(sameSecret('abc', undefined), false);
});
