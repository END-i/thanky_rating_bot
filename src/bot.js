// Що робити з оновленням від Telegram: зарахувати подяку або відповісти на команду.
import { isThanks } from './thanks.js';
import { addThanks, saveNames, topHelpers, personalStats, moveChat } from './store.js';

/** Службовий акаунт «Telegram», від якого в групі обговорення з'являються дописи каналу. */
const TELEGRAM_SERVICE_ID = 777000;
const MAX_DAYS = 3650;
const REACTION = '👍';

/** Українська множина: plural(1, ['подяка', 'подяки', 'подяк']) → 'подяка', 2 → 'подяки', 5 → 'подяк'. */
export function plural(n, [one, few, many]) {
  const mod10 = n % 10, mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

const thanksCount = (n) => `${n} ${plural(n, ['подяка', 'подяки', 'подяк'])}`;

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Ім'я людини як у Telegram: ім'я й прізвище, без @ — щоб рейтинг нікого не тегав. */
export const displayName = (user) => [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || String(user.id);

/** Чи жива це людина в чаті, а не бот, канал чи анонімний адмін. */
const isPerson = (user, message) => Boolean(user) && !user.is_bot && user.id !== TELEGRAM_SERVICE_ID && !message.sender_chat;

/** Команда з тексту: «/top@thanks_bot 30» → { name: 'top', arg: '30' }; чужі команди (для іншого бота) — null. */
export function parseCommand(text, botUsername) {
  const m = /^\/([a-z_]+)(?:@(\w+))?(?:\s+(.*))?$/is.exec(text ?? '');
  if (!m) return null;
  if (m[2] && botUsername && m[2].toLowerCase() !== botUsername.toLowerCase()) return null;
  return { name: m[1].toLowerCase(), arg: (m[3] ?? '').trim() };
}

/** «/top 30» — за 30 днів, «/top week» / «/top month» — за тиждень / місяць; інакше за весь час. */
export function parseDays(arg) {
  const word = { week: 7, тиждень: 7, month: 30, місяць: 30, year: 365, рік: 365 }[arg.toLowerCase()];
  if (word) return word;
  const n = Number.parseInt(arg, 10);
  return Number.isInteger(n) && n > 0 ? Math.min(n, MAX_DAYS) : 0;
}

const MEDALS = ['🥇', '🥈', '🥉'];

export function topText(rows, days) {
  const period = days ? ` за ${days} ${plural(days, ['день', 'дні', 'днів'])}` : '';
  if (!rows.length) return `Подяк${period} ще немає. Дайте відповідь на чуже повідомлення словом «дякую» — і бот зарахує подяку.`;
  const lines = rows.map((r, i) => `${MEDALS[i] ?? `${i + 1}.`} ${escapeHtml(r.name)} — ${thanksCount(r.count)}`);
  return [`🏆 <b>Найкорисніші в чаті${period}</b>`, '', ...lines].join('\n');
}

export function meText(name, { count, place, given }) {
  const got = count ? `${thanksCount(count)}, ${place}-е місце в чаті` : 'подяк поки немає';
  return `${escapeHtml(name)}: ${got}. Подяк від вас іншим — ${given}.`;
}

export const HELP = [
  'Бот рахує подяки в чаті й показує, хто найбільше допомагає.',
  '',
  'Як подякувати: дайте відповідь (Reply) на повідомлення людини словом «дякую», «спасибі» чи «thanks».',
  'Одна людина може подякувати іншій раз на добу. Подяка собі, ботам і каналам не рахується, «дякую, але не допомогло» — теж.',
  '',
  '/top — рейтинг за весь час',
  '/top 30 або /top month — за останні 30 днів, /top week — за тиждень',
  '/me — мої подяки й місце',
].join('\n');

/**
 * Обробити оновлення. ctx: { db, telegram(method, params), botUsername }.
 * Повертає, що сталося — для журналу й тестів.
 */
export async function handleUpdate(update, ctx) {
  const message = update.message;
  if (!message?.chat) return 'ignored';
  const chat = message.chat;
  const inGroup = chat.type === 'group' || chat.type === 'supergroup';

  if (message.migrate_to_chat_id) {
    await moveChat(ctx.db, chat.id, message.migrate_to_chat_id);
    return 'migrated';
  }

  const text = message.text ?? message.caption ?? '';
  const reply = (params) => ctx.telegram('sendMessage', {
    chat_id: chat.id,
    ...(message.is_topic_message ? { message_thread_id: message.message_thread_id } : {}),
    reply_parameters: { message_id: message.message_id, allow_sending_without_reply: true },
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    ...params,
  });

  const command = parseCommand(text, ctx.botUsername);
  if (command) {
    if (command.name === 'start' || command.name === 'help') {
      await reply({ text: inGroup ? HELP : `${HELP}\n\nДодайте бота в групу — і він почне рахувати подяки там.` });
      return 'help';
    }
    if (!inGroup) return 'ignored';
    if (command.name === 'top') {
      const days = parseDays(command.arg);
      await reply({ text: topText(await topHelpers(ctx.db, { chatId: chat.id, days, now: message.date }), days) });
      return 'top';
    }
    if (command.name === 'me' && isPerson(message.from, message)) {
      await reply({ text: meText(displayName(message.from), await personalStats(ctx.db, { chatId: chat.id, userId: message.from.id })) });
      return 'me';
    }
    return 'ignored';
  }

  const target = message.reply_to_message;
  // у темах форуму повідомлення без Reply формально відповідає на «тему створено» — це не відповідь людині
  if (!inGroup || !target || target.forum_topic_created || !isThanks(text)) return 'ignored';
  const giver = message.from, receiver = target.from;
  if (!isPerson(giver, message) || !isPerson(receiver, target) || giver.id === receiver.id) return 'ignored';

  await saveNames(ctx.db, [giver, receiver].map((u) => ({ id: u.id, name: displayName(u) })));
  const counted = await addThanks(ctx.db, { chatId: chat.id, giverId: giver.id, receiverId: receiver.id, date: message.date });
  if (!counted) return 'repeat';
  // реакція замість повідомлення: видно, що подяку зараховано, і чат не засмічується
  await ctx.telegram('setMessageReaction', { chat_id: chat.id, message_id: message.message_id, reaction: [{ type: 'emoji', emoji: REACTION }] });
  return 'thanked';
}
