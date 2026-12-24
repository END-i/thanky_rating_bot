import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testDb } from './d1.js';
import { handleUpdate, parseCommand, parseDays, plural, displayName, topText, meText, HELP, PRIVATE_ONLY } from '../src/bot.js';

const NOON = Date.UTC(2026, 11, 24, 10) / 1000;
const GROUP = { id: -1001, type: 'supergroup', title: 'Чат' };
const OLYA = { id: 1, is_bot: false, first_name: 'Оля', last_name: 'Коваль' };
const TARAS = { id: 2, is_bot: false, first_name: 'Тарас' };
const IRA = { id: 3, is_bot: false, first_name: 'Іра <3' };

let nextId = 100;
/** Повідомлення, як його надсилає Telegram. */
const msg = (from, text, extra = {}) => ({ message_id: nextId++, from, chat: GROUP, date: NOON, text, ...extra });
const replyTo = (target, from, text, extra = {}) => msg(from, text, { reply_to_message: target, ...extra });

function setup() {
  const calls = [];
  const ctx = { db: testDb(), botUsername: 'thanks_bot', telegram: async (method, params) => { calls.push([method, params]); return { ok: true }; } };
  const send = (message) => handleUpdate({ update_id: nextId++, message }, ctx);
  const texts = () => calls.filter(([m]) => m === 'sendMessage').map(([, p]) => p.text);
  return { ctx, calls, send, texts };
}

test('подяка у відповідь: зараховано, бот відповідає на «дякую», як змінився рейтинг; реакцій не ставить', async () => {
  const { send, calls, texts } = setup();
  const question = msg(TARAS, 'Як налаштувати роутер?');
  const answer = replyTo(question, OLYA, 'Скинь до заводських');
  const thanks = replyTo(answer, TARAS, 'Дякую, допомогло!');
  assert.equal(await send(thanks), 'thanked');
  assert.equal(calls.length, 1, 'одне повідомлення, без реакції');
  const [method, params] = calls[0];
  assert.equal(method, 'sendMessage');
  assert.equal(params.text, '🙏 Тарас → <b>Оля Коваль</b>: +1 бал\nРазом 1 бал, місце в чаті — 1');
  assert.equal(params.reply_parameters.message_id, thanks.message_id, 'відповідь саме на «дякую»');
  assert.equal(params.parse_mode, 'HTML');
  // ще одна подяка від іншої людини — разом 2, місце вже порахував рейтинг
  await send(replyTo(msg(IRA, 'Ось'), TARAS, 'дякую', { date: NOON + 60 })); // одна подяка, як в Олі, але пізніше — друге місце
  await send(replyTo(answer, IRA, 'спасибі', { date: NOON + 120 }));
  assert.equal(texts().at(-1), '🙏 Іра &lt;3 → <b>Оля Коваль</b>: +1 бал\nРазом 2 бали, місце в чаті — 1');
  assert.equal(texts().at(-2), '🙏 Тарас → <b>Іра &lt;3</b>: +1 бал\nРазом 1 бал, місце в чаті — 2');
  await send(msg(TARAS, '/top'));
  assert.match(texts().at(-1), /🥇 Оля Коваль — 2 бали/);
});

test('одна подяка на добу від людини людині: повтор не рахується — без повідомлення', async () => {
  const { send, calls } = setup();
  const answer = msg(OLYA, 'Ось');
  assert.equal(await send(replyTo(answer, TARAS, 'дякую')), 'thanked');
  assert.equal(await send(replyTo(answer, TARAS, 'ще раз дякую')), 'repeat');
  assert.equal(calls.length, 1, 'лише повідомлення за першу');
  assert.equal(await send(replyTo(answer, TARAS, 'дякую', { date: NOON + 86400 })), 'thanked');
  assert.equal(calls.length, 2);
});

test('не рахується: собі, ботові, каналу, анонімному адміну, без Reply, без «дякую», в особистому чаті', async () => {
  const { send, calls } = setup();
  const mine = msg(OLYA, 'Ось');
  const bot = msg({ id: 9, is_bot: true, first_name: 'Бот' }, 'Я бот');
  const channelPost = msg({ id: 777000, is_bot: false, first_name: 'Telegram' }, 'Допис каналу', { sender_chat: { id: -1002, type: 'channel' }, is_automatic_forward: true });
  const anonymous = msg({ id: 1087968824, is_bot: true, first_name: 'Group' }, 'Від адміна', { sender_chat: GROUP });
  const cases = [
    replyTo(mine, OLYA, 'дякую'),
    replyTo(bot, OLYA, 'дякую'),
    replyTo(channelPost, OLYA, 'дякую за допис'),
    replyTo(anonymous, OLYA, 'дякую'),
    replyTo(msg(TARAS, 'Ось'), { id: 1087968824, is_bot: true, first_name: 'Group' }, 'дякую', { sender_chat: GROUP }),
    replyTo(msg(TARAS, 'Ось'), OLYA, 'ок'),
    replyTo(msg(TARAS, 'Ось'), OLYA, 'дякую, але не допомогло'),
    replyTo(msg(TARAS, 'Ось'), undefined, 'дякую'),
    replyTo(msg(TARAS, 'Ось'), OLYA, undefined, { sticker: { emoji: '🙏' } }), // стікер без тексту
    msg(OLYA, 'дякую всім'),
    replyTo(msg(TARAS, 'Ось', { chat: { id: 5, type: 'private' } }), OLYA, 'дякую', { chat: { id: 5, type: 'private' } }),
  ];
  for (const m of cases) assert.equal(await send(m), 'ignored', m.text);
  assert.equal(calls.length, 0);
});

test('кожна перевірка «чи це людина» працює сама: від імені каналу (sender_chat), службовий акаунт 777000 без sender_chat', async () => {
  const { send, calls } = setup();
  // людина пише від імені свого каналу: у from може бути звичайний акаунт, але повідомлення — від каналу
  const asChannel = { sender_chat: { id: -1009, type: 'channel', title: 'Канал' } };
  assert.equal(await send(replyTo(msg(TARAS, 'Ось', asChannel), OLYA, 'дякую')), 'ignored', 'дякують каналу');
  assert.equal(await send(replyTo(msg(TARAS, 'Ось'), OLYA, 'дякую', asChannel)), 'ignored', 'дякує канал');
  const service = { id: 777000, is_bot: false, first_name: 'Telegram' };
  assert.equal(await send(replyTo(msg(service, 'Допис'), OLYA, 'дякую')), 'ignored', 'службовий акаунт');
  assert.equal(calls.length, 0);
});

test('теми форуму: повідомлення без Reply «відповідає» на створення теми — не подяка; відповідь у темі — подяка, рейтинг — у ту саму тему', async () => {
  const { send, calls } = setup();
  const topic = msg(TARAS, undefined, { forum_topic_created: { name: 'Питання' }, message_id: 50 });
  const inTopic = { is_topic_message: true, message_thread_id: 50 };
  assert.equal(await send(replyTo(topic, OLYA, 'дякую за тему', inTopic)), 'ignored');
  const answer = replyTo(topic, OLYA, 'Ось відповідь', inTopic);
  assert.equal(await send(replyTo(answer, TARAS, 'дякую', inTopic)), 'thanked');
  await send(replyTo(topic, TARAS, '/top', inTopic));
  const [, top] = calls.at(-1);
  assert.equal(top.message_thread_id, 50);
});

test('подяка в підписі до фото теж рахується; ім\'я в рейтингу без HTML-ін\'єкцій', async () => {
  const { send, texts } = setup();
  const answer = msg(IRA, 'Ось');
  assert.equal(await send({ ...replyTo(answer, OLYA, undefined), caption: 'дякую!' }), 'thanked');
  assert.match(texts()[0], /<b>Іра &lt;3<\/b>/, 'ім\'я в повідомленні про подяку теж екрановане');
  await send(msg(OLYA, '/top'));
  assert.match(texts().at(-1), /Іра &lt;3 — 1 бал/);
});

test('/top: порожньо, за весь час і за останні дні; відповідь — Reply на команду', async () => {
  const { send, calls, texts } = setup();
  const cmd = msg(OLYA, '/top');
  await send(cmd);
  assert.match(texts()[0], /^Балів ще немає/);
  assert.equal(calls[0][1].reply_parameters.message_id, cmd.message_id);
  assert.equal(calls[0][1].parse_mode, 'HTML');
  await send(replyTo(msg(TARAS, 'a', { date: NOON - 40 * 86400 }), OLYA, 'дякую', { date: NOON - 40 * 86400 }));
  await send(replyTo(msg(IRA, 'b'), OLYA, 'дякую'));
  await send(replyTo(msg(IRA, 'c'), TARAS, 'дякую'));
  await send(msg(OLYA, '/top@thanks_bot'));
  assert.equal(texts().at(-1), '🏆 <b>Найкорисніші в чаті</b>\n\n🥇 Іра &lt;3 — 2 бали\n🥈 Тарас — 1 бал');
  await send(msg(OLYA, '/top 30'));
  assert.equal(texts().at(-1), '🏆 <b>Найкорисніші в чаті за 30 днів</b>\n\n🥇 Іра &lt;3 — 2 бали');
  await send(msg(OLYA, '/top week', { date: NOON + 30 * 86400 }));
  assert.match(texts().at(-1), /^Балів за 7 днів ще немає/);
});

test('/me: подяки, місце й скільки подякували іншим; анонімному адміну — нічого', async () => {
  const { send, texts } = setup();
  await send(msg(OLYA, '/me'));
  assert.equal(texts()[0], 'Оля Коваль: балів поки немає. Подяк від вас іншим — 0.');
  await send(replyTo(msg(OLYA, 'a'), TARAS, 'дякую'));
  await send(replyTo(msg(TARAS, 'b'), OLYA, 'спасибі'));
  await send(replyTo(msg(OLYA, 'c'), IRA, 'thanks'));
  await send(msg(TARAS, '/me'));
  assert.equal(texts().at(-1), 'Тарас: 1 бал, місце в чаті — 2. Подяк від вас іншим — 1.');
  assert.equal(await send(msg({ id: 1087968824, is_bot: true, first_name: 'Group' }, '/me', { sender_chat: GROUP })), 'ignored');
});

test('команди: /help у групі й в особистому чаті; чужі команди й команди для іншого бота — без відповіді', async () => {
  const { send, texts } = setup();
  assert.equal(await send(msg(OLYA, '/help')), 'help');
  assert.equal(texts()[0], HELP);
  assert.equal(await send(msg(OLYA, '/start', { chat: { id: 5, type: 'private' } })), 'help');
  assert.match(texts()[1], /Додайте бота в групу/);
  assert.equal(await send(msg(OLYA, '/top@other_bot')), 'ignored');
  assert.equal(await send(msg(OLYA, '/ban')), 'ignored');
  assert.equal(await send(msg(OLYA, '/ban', { chat: { id: 5, type: 'private' } })), 'ignored');
  assert.equal(texts().length, 2);
});

test('/top і /me в особистому чаті: пояснення, що рейтинг — у групах', async () => {
  const { send, texts } = setup();
  const dm = { chat: { id: 5, type: 'private' } };
  assert.equal(await send(msg(OLYA, '/top', dm)), 'private');
  assert.equal(await send(msg(OLYA, '/me', dm)), 'private');
  assert.deepEqual(texts(), [PRIVATE_ONLY, PRIVATE_ONLY]);
  assert.equal(await send(replyTo(msg(TARAS, 'a', dm), OLYA, 'дякую', dm)), 'ignored', 'подяки в особистому не рахуються');
});

test('бота додали в групу: одне привітання з поясненням; додали когось іншого — тиша', async () => {
  const { send, texts, ctx } = setup();
  const self = { id: 99, is_bot: true, first_name: 'Рейтинг', username: 'Thanks_Bot' };
  assert.equal(await send(msg(OLYA, undefined, { new_chat_members: [TARAS, self] })), 'welcome');
  assert.equal(texts()[0], `👋 ${HELP}`);
  assert.equal(await send(msg(OLYA, undefined, { new_chat_members: [TARAS] })), 'ignored');
  assert.equal(await send(msg(OLYA, undefined, { new_chat_members: [{ ...self, username: 'other_bot' }] })), 'ignored');
  ctx.botUsername = '';
  assert.equal(await send(msg(OLYA, undefined, { new_chat_members: [self] })), 'ignored', 'ім\'я бота не задане — не знаємо, чи це ми');
  assert.equal(texts().length, 1);
});

test('оновлення без повідомлення (редагування, вступ у чат) — пропускаються; група стала супергрупою — подяки переходять', async () => {
  const { ctx, send } = setup();
  assert.equal(await handleUpdate({ update_id: 1, edited_message: msg(OLYA, 'дякую') }, ctx), 'ignored');
  assert.equal(await handleUpdate({ update_id: 2, message: {} }, ctx), 'ignored');
  const old = { id: -5, type: 'group' };
  await send(replyTo(msg(TARAS, 'a', { chat: old }), OLYA, 'дякую', { chat: old }));
  assert.equal(await send(msg(OLYA, undefined, { chat: old, migrate_to_chat_id: -1005 })), 'migrated');
  const { results } = await ctx.db.prepare('SELECT chat_id FROM thanks').all();
  assert.deepEqual(results, [{ chat_id: -1005 }]);
  // те саме з боку нової супергрупи (migrate_from_chat_id): повтор нічого не ламає
  assert.equal(await send(msg(OLYA, undefined, { chat: { id: -1005, type: 'supergroup' }, migrate_from_chat_id: -5 })), 'migrated');
  assert.deepEqual((await ctx.db.prepare('SELECT chat_id FROM thanks').all()).results, [{ chat_id: -1005 }]);
  // лише нова сторона: стара група не надіслала нічого
  await send(replyTo(msg(TARAS, 'b', { chat: { id: -6, type: 'group' } }), OLYA, 'дякую', { chat: { id: -6, type: 'group' } }));
  await send(msg(OLYA, undefined, { chat: { id: -1006, type: 'supergroup' }, migrate_from_chat_id: -6 }));
  assert.deepEqual((await ctx.db.prepare('SELECT chat_id FROM thanks ORDER BY chat_id').all()).results, [{ chat_id: -1006 }, { chat_id: -1005 }]);
});

test('розбір команд і днів', () => {
  assert.deepEqual(parseCommand('/top', 'thanks_bot'), { name: 'top', arg: '' });
  assert.deepEqual(parseCommand('/TOP@Thanks_Bot  30 ', 'thanks_bot'), { name: 'top', arg: '30' });
  assert.deepEqual(parseCommand('/top@any_bot', ''), { name: 'top', arg: '' }, 'ім\'я бота не задане — приймаємо');
  assert.equal(parseCommand('/top@other_bot', 'thanks_bot'), null);
  assert.equal(parseCommand('дякую', 'thanks_bot'), null);
  assert.equal(parseCommand(undefined, 'thanks_bot'), null);
  assert.equal(parseDays(''), 0);
  assert.equal(parseDays('30'), 30);
  assert.equal(parseDays('Month'), 30);
  assert.equal(parseDays('тиждень'), 7);
  assert.equal(parseDays('рік'), 365);
  assert.equal(parseDays('-3'), 0);
  assert.equal(parseDays('щось'), 0);
  assert.equal(parseDays('99999'), 3650);
});

test('тексти: множина, ім\'я, рейтинг на 10 місць', () => {
  const forms = ['подяка', 'подяки', 'подяк'];
  assert.deepEqual([1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 101, 111].map((n) => plural(n, forms)),
    ['подяка', 'подяки', 'подяки', 'подяк', 'подяк', 'подяк', 'подяк', 'подяка', 'подяки', 'подяк', 'подяка', 'подяк']);
  assert.equal(displayName({ id: 7, first_name: 'Оля', last_name: 'Коваль' }), 'Оля Коваль');
  assert.equal(displayName({ id: 7, first_name: '', username: 'olya' }), 'olya');
  assert.equal(displayName({ id: 7 }), '7');
  const rows = Array.from({ length: 4 }, (_, i) => ({ name: `П${i}`, count: 10 - i }));
  assert.equal(topText(rows, 1), '🏆 <b>Найкорисніші в чаті за 1 день</b>\n\n🥇 П0 — 10 балів\n🥈 П1 — 9 балів\n🥉 П2 — 8 балів\n4. П3 — 7 балів');
  assert.match(topText([], 3), /за 3 дні/);
  assert.equal(meText('A&B', { count: 5, place: 1, given: 2 }), 'A&amp;B: 5 балів, місце в чаті — 1. Подяк від вас іншим — 2.');
});
