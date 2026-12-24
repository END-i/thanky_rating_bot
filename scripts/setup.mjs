// Під'єднати бота до Worker: вебхук із секретом і список команд у меню Telegram.
// npm run setup — BOT_TOKEN, WEBHOOK_SECRET і WORKER_URL з .env (або зі змінних середовища)
import { pathToFileURL } from 'node:url';

export const COMMANDS = [
  { command: 'top', description: 'Рейтинг: хто найбільше допомагає' },
  { command: 'me', description: 'Мої подяки й місце' },
  { command: 'help', description: 'Як працює бот' },
];

/** Виклики Bot API, які налаштовують бота. */
export function setupCalls({ workerUrl, secret }) {
  if (!/^https:\/\//.test(workerUrl ?? '')) throw new Error('WORKER_URL має починатися з https://');
  if (!/^[A-Za-z0-9_-]{16,256}$/.test(secret ?? '')) throw new Error('WEBHOOK_SECRET: 16–256 символів A–Z, a–z, 0–9, _ і -');
  return [
    ['setWebhook', {
      url: `${workerUrl.replace(/\/+$/, '')}/webhook`,
      secret_token: secret,
      allowed_updates: ['message'],
      drop_pending_updates: true,
    }],
    ['setMyCommands', { commands: COMMANDS, scope: { type: 'all_group_chats' } }],
    ['setMyCommands', { commands: COMMANDS }],
  ];
}

export async function setup(env, fetchImpl = fetch, log = console.log) {
  if (!env.BOT_TOKEN) throw new Error('Немає BOT_TOKEN');
  const call = async (method, params = {}) => {
    // TELEGRAM_API — лише для тестів: підставний Telegram на localhost
    const response = await fetchImpl(`${env.TELEGRAM_API || 'https://api.telegram.org'}/bot${env.BOT_TOKEN}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params),
    });
    const data = await response.json();
    if (!data.ok) throw new Error(`${method}: ${data.description}`);
    return data.result;
  };
  const calls = setupCalls({ workerUrl: env.WORKER_URL, secret: env.WEBHOOK_SECRET });
  const me = await call('getMe');
  for (const [method, params] of calls) await call(method, params);
  log(`Готово: @${me.username} → ${calls[0][1].url}`);
  if (!me.can_read_all_group_messages) {
    log('Увага: бот не бачить звичайних повідомлень у групах. BotFather → /setprivacy → Disable, потім видаліть бота з групи й додайте знову.');
  }
  log(`Впишіть "BOT_USERNAME": "${me.username}" у vars у wrangler.jsonc і зробіть npm run deploy — тоді бот не відповідатиме на /top@інший_бот.`);
  return me;
}

/* node:coverage ignore next */
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await setup(process.env);
