// Робота з базою D1: подяки, імена, рейтинг.

const DAY_FORMAT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Дата за Києвом, «2026-12-24»: від неї рахується «одна подяка на добу». */
export const kyivDay = (seconds) => DAY_FORMAT.format(new Date(seconds * 1000));

/** Запам'ятати подяку. false — ця людина вже дякувала цій сьогодні. */
export async function addThanks(db, { chatId, giverId, receiverId, date }) {
  const result = await db
    .prepare('INSERT OR IGNORE INTO thanks (chat_id, giver_id, receiver_id, day, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(chatId, giverId, receiverId, kyivDay(date), date)
    .run();
  return result.meta.changes === 1;
}

/** Імена людей — для рейтингу. */
export async function saveNames(db, users) {
  await db.batch(users.map(({ id, name }) => db
    .prepare('INSERT INTO users (user_id, name) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET name = excluded.name')
    .bind(id, name)));
}

const since = (now, days) => (days ? now - days * 86400 : 0);

/** Найбільше подяк у чаті: за весь час або за останні days днів. Однакова кількість — раніше отримав, вище. */
export async function topHelpers(db, { chatId, days, now, limit = 10 }) {
  const { results } = await db
    .prepare(`SELECT t.receiver_id AS id, COALESCE(u.name, '?') AS name, COUNT(*) AS count, MIN(t.created_at) AS first
      FROM thanks t LEFT JOIN users u ON u.user_id = t.receiver_id
      WHERE t.chat_id = ? AND t.created_at >= ?
      GROUP BY t.receiver_id ORDER BY count DESC, first ASC LIMIT ?`)
    .bind(chatId, since(now, days), limit)
    .all();
  return results.map(({ id, name, count }) => ({ id, name, count }));
}

/** Скільки подяк у людини та яке місце в чаті (null — подяк ще немає). */
export async function personalStats(db, { chatId, userId }) {
  const row = await db
    .prepare(`WITH totals AS (
        SELECT receiver_id, COUNT(*) AS count, MIN(created_at) AS first FROM thanks WHERE chat_id = ? GROUP BY receiver_id
      )
      SELECT me.count AS count,
        (SELECT COUNT(*) FROM totals o WHERE o.count > me.count OR (o.count = me.count AND o.first < me.first)) + 1 AS place
      FROM totals me WHERE me.receiver_id = ?`)
    .bind(chatId, userId)
    .first();
  const given = await db.prepare('SELECT COUNT(*) AS n FROM thanks WHERE chat_id = ? AND giver_id = ?').bind(chatId, userId).first();
  return { count: row?.count ?? 0, place: row?.place ?? null, given: given.n };
}

/** Група стала супергрупою, і в неї новий id: подяки переходять разом з нею. */
export async function moveChat(db, fromId, toId) {
  await db.batch([
    db.prepare('UPDATE OR IGNORE thanks SET chat_id = ? WHERE chat_id = ?').bind(toId, fromId),
    // подяка за той самий день уже є в новому чаті — у старому лишився дубль
    db.prepare('DELETE FROM thanks WHERE chat_id = ?').bind(fromId),
  ]);
}
