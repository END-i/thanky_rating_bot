import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testDb } from './d1.js';
import { handleUpdate } from '../src/bot.js';
import { kyivDay } from '../src/store.js';

/** Відтворюваний випадковий генератор (mulberry32): падіння можна повторити за тим самим зерном. */
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TEXTS = [undefined, '', 'дякую', 'Дякую, допомогло', 'дякую, але не допомогло', 'ні, дякую', 'не дякуй', 'thanks!', 'спс', '/top', '/top 30',
  '/top -5', '/top 99999999999999999999', '/top week', '/me', '/help', '/start', '/top@other_bot', '/top@thanks_bot', '/', '/дякую', 'ok',
  '<b>дякую</b>', 'дякую '.repeat(500), '🙏', '\u0000дякую', 'дякую\nдякую', '/me@thanks_bot extra args'];
const USERS = [
  undefined,
  { id: 1, is_bot: false, first_name: 'Оля' },
  { id: 2, is_bot: false, first_name: '<script>', last_name: '&amp;' },
  { id: 3, is_bot: false, first_name: '', username: 'nick' },
  { id: 4, is_bot: true, first_name: 'Бот', username: 'thanks_bot' },
  { id: 777000, is_bot: false, first_name: 'Telegram' },
  { id: 1087968824, is_bot: true, first_name: 'Group' },
];
const CHATS = [{ id: -1, type: 'supergroup' }, { id: -2, type: 'group' }, { id: 3, type: 'private' }, { id: -4, type: 'channel' }, { id: -5, type: 'supergroup', is_forum: true }];

function randomMessage(rnd, migrations, depth = 0) {
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const m = { message_id: Math.floor(rnd() * 1e6), date: 1_780_000_000 + Math.floor(rnd() * 3 * 86400), chat: pick(CHATS), from: pick(USERS), text: pick(TEXTS) };
  if (rnd() < 0.2) m.caption = pick(TEXTS);
  if (rnd() < 0.1) m.sender_chat = pick(CHATS);
  if (rnd() < 0.15) Object.assign(m, { is_topic_message: true, message_thread_id: Math.floor(rnd() * 100) });
  if (rnd() < 0.05) m.forum_topic_created = { name: 'Тема' };
  if (rnd() < 0.05) m.new_chat_members = [pick(USERS)].filter(Boolean);
  if (migrations && rnd() < 0.03) m.migrate_to_chat_id = -1000 - Math.floor(rnd() * 5);
  if (migrations && rnd() < 0.03) m.migrate_from_chat_id = -Math.floor(rnd() * 5);
  if (depth === 0 && rnd() < 0.6) m.reply_to_message = randomMessage(rnd, migrations, 1);
  return m;
}

const isPerson = (u, m) => Boolean(u) && !u.is_bot && u.id !== 777000 && !m.sender_chat;

async function fuzz(seed, migrations) {
  const rnd = random(seed);
  const calls = [];
  const ctx = { db: testDb(), botUsername: 'thanks_bot', telegram: async (method, params) => { calls.push([method, params]); return { ok: true }; } };
  const results = {};
  const keys = [];
  for (let i = 0; i < 3000; i++) {
    const message = randomMessage(rnd, migrations);
    const update = rnd() < 0.03 ? { update_id: i } : { update_id: i, message };
    const before = calls.length;
    const result = await handleUpdate(update, ctx);
    results[result] = (results[result] ?? 0) + 1;
    if (result === 'thanked') {
      keys.push([message.chat.id, message.from.id, message.reply_to_message.from.id, kyivDay(message.date)].join(','));
      const target = message.reply_to_message;
      assert.ok(['group', 'supergroup'].includes(message.chat.type), `#${i}: подяка поза групою`);
      assert.ok(isPerson(message.from, message) && isPerson(target.from, target), `#${i}: подяка не від людини чи не людині`);
      assert.notEqual(message.from.id, target.from.id, `#${i}: подяка собі`);
      assert.ok(!target.forum_topic_created, `#${i}: подяка за створення теми`);
    }
    for (const [method, params] of calls.slice(before)) {
      assert.ok(['sendMessage', 'setMessageReaction'].includes(method), method);
      assert.equal(params.chat_id, message.chat.id, `#${i}: відповідь в інший чат`);
      if (method === 'sendMessage') {
        assert.ok(params.text.length <= 4096, `#${i}: довше за ліміт Telegram`);
        assert.doesNotMatch(params.text, /<(?!\/?b>)/, `#${i}: неекранований HTML`);
      }
    }
  }
  return { results, keys };
}

test('випадкові оновлення (3000): не падає; подяка — лише людина людині у групі у відповідь; одна на добу для пари в чаті', async () => {
  const { results, keys } = await fuzz(20261224, false);
  assert.equal(new Set(keys).size, keys.length, 'дві подяки однієї пари за добу в чаті');
  // генератор справді дійшов до всіх гілок
  for (const r of ['thanked', 'repeat', 'ignored', 'top', 'me', 'help', 'private', 'welcome']) assert.ok(results[r] > 0, `ні разу: ${r}`);
});

test('випадкові оновлення з переходами в супергрупу (3000): не падає, правила подяк ті самі', async () => {
  const { results } = await fuzz(424242, true);
  assert.ok(results.migrated > 0 && results.thanked > 0);
});
