import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testDb } from './d1.js';
import { kyivDay, addThanks, saveNames, topHelpers, personalStats, moveChat } from '../src/store.js';

const DAY = 86400;
// 24.12.2026 12:00 за Києвом
const NOON = Date.UTC(2026, 11, 24, 10) / 1000;

test('доба — за Києвом: 23:30 і 00:30 за Києвом — різні дні, хоч за UTC це той самий день', () => {
  assert.equal(kyivDay(NOON), '2026-12-24');
  assert.equal(kyivDay(Date.UTC(2026, 11, 24, 21, 30) / 1000), '2026-12-24'); // 23:30 Київ
  assert.equal(kyivDay(Date.UTC(2026, 11, 24, 22, 30) / 1000), '2026-12-25'); // 00:30 Київ
  assert.equal(kyivDay(Date.UTC(2026, 6, 1, 21, 30) / 1000), '2026-07-02'); // літній час: 00:30 Київ
});

test('подяка: одна від людини одній людині за добу; наступного дня — знову', async () => {
  const db = testDb();
  const t = { chatId: -1, giverId: 1, receiverId: 2, date: NOON };
  assert.equal(await addThanks(db, t), true);
  assert.equal(await addThanks(db, { ...t, date: NOON + 3600 }), false);
  assert.equal(await addThanks(db, { ...t, receiverId: 3 }), true, 'іншій людині — можна');
  assert.equal(await addThanks(db, { ...t, chatId: -2 }), true, 'в іншому чаті — окремо');
  assert.equal(await addThanks(db, { ...t, date: NOON + DAY }), true);
});

test('рейтинг: за кількістю, однакова — хто раніше отримав; лише цей чат; за останні дні', async () => {
  const db = testDb();
  await saveNames(db, [{ id: 2, name: 'Оля' }, { id: 3, name: 'Тарас' }, { id: 4, name: 'Ім' }]);
  await saveNames(db, [{ id: 4, name: 'Іра' }]); // нове ім'я замінює старе
  const thank = (giverId, receiverId, date, chatId = -1) => addThanks(db, { chatId, giverId, receiverId, date });
  await thank(1, 3, NOON - 40 * DAY); // давно
  await thank(1, 2, NOON - 2 * DAY);
  await thank(5, 2, NOON - DAY);
  await thank(1, 4, NOON - DAY + 10);
  await thank(5, 4, NOON);
  await thank(6, 9, NOON); // без імені
  await thank(1, 3, NOON, -2); // інший чат

  assert.deepEqual(await topHelpers(db, { chatId: -1, now: NOON }), [
    { id: 2, name: 'Оля', count: 2 }, { id: 4, name: 'Іра', count: 2 }, { id: 3, name: 'Тарас', count: 1 }, { id: 9, name: '?', count: 1 },
  ]);
  assert.deepEqual((await topHelpers(db, { chatId: -1, now: NOON, days: 30 })).map((r) => r.id), [2, 4, 9]);
  assert.deepEqual((await topHelpers(db, { chatId: -1, now: NOON, limit: 1 })).map((r) => r.id), [2]);
  assert.deepEqual(await topHelpers(db, { chatId: -3, now: NOON }), []);

  assert.deepEqual(await personalStats(db, { chatId: -1, userId: 4 }), { count: 2, place: 2, given: 0 });
  assert.deepEqual(await personalStats(db, { chatId: -1, userId: 2 }), { count: 2, place: 1, given: 0 });
  assert.deepEqual(await personalStats(db, { chatId: -1, userId: 9 }), { count: 1, place: 4, given: 0 }, 'у Тараса теж одна, але раніше');
  assert.deepEqual(await personalStats(db, { chatId: -1, userId: 1 }), { count: 0, place: null, given: 3 });
});

test('рейтинг при однаковій кількості: вище той, хто першим отримав подяку, а не менший id', async () => {
  const db = testDb();
  await addThanks(db, { chatId: -1, giverId: 1, receiverId: 50, date: NOON - 100 });
  await addThanks(db, { chatId: -1, giverId: 1, receiverId: 5, date: NOON });
  assert.deepEqual((await topHelpers(db, { chatId: -1, now: NOON })).map((r) => r.id), [50, 5]);
  assert.equal((await personalStats(db, { chatId: -1, userId: 5 })).place, 2);
});

test('група стала супергрупою: подяки переходять у новий чат, дублі за той самий день не ламають перенесення', async () => {
  const db = testDb();
  await addThanks(db, { chatId: -1, giverId: 1, receiverId: 2, date: NOON });
  await addThanks(db, { chatId: -1, giverId: 1, receiverId: 3, date: NOON + 1 });
  await addThanks(db, { chatId: -100, giverId: 1, receiverId: 3, date: NOON }); // уже є в новому чаті
  await moveChat(db, -1, -100);
  assert.deepEqual((await topHelpers(db, { chatId: -100, now: NOON + 1 })).map((r) => [r.id, r.count]), [[2, 1], [3, 1]]);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM thanks WHERE chat_id = -1').first()).n, 0, 'у старому чаті нічого не лишилось');
});
