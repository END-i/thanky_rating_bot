// Cloudflare Worker: Telegram надсилає сюди кожне повідомлення чату (вебхук).
import { handleUpdate } from './bot.js';

const DEFAULT_API = 'https://api.telegram.org';

/** Виклик Bot API. Помилку Telegram пише в журнал і не кидає: інакше Telegram повторюватиме те саме оновлення. */
export function telegramClient(env, fetchImpl = fetch) {
  const base = `${env.TELEGRAM_API || DEFAULT_API}/bot${env.BOT_TOKEN}`;
  return async (method, params) => {
    const response = await fetchImpl(`${base}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = await response.json().catch(() => ({ ok: false, description: `HTTP ${response.status}` }));
    if (!data.ok) console.error(`Telegram ${method}: ${data.description}`);
    return data;
  };
}

/** Однакова тривалість порівняння: секрет не вгадати за часом відповіді. */
export function sameSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export default {
  async fetch(request, env, _ctx, fetchImpl = fetch) {
    const url = new URL(request.url);
    if (url.pathname !== '/webhook') return new Response('thanks-bot працює', { status: url.pathname === '/' ? 200 : 404 });
    if (request.method !== 'POST') return new Response('Лише POST', { status: 405 });
    if (!env.WEBHOOK_SECRET || !env.BOT_TOKEN) return new Response('Немає BOT_TOKEN чи WEBHOOK_SECRET', { status: 500 });
    if (!sameSecret(request.headers.get('x-telegram-bot-api-secret-token'), env.WEBHOOK_SECRET)) {
      return new Response('Чужий запит', { status: 401 });
    }
    let update;
    try {
      update = await request.json();
    } catch {
      return new Response('Не JSON', { status: 400 });
    }
    try {
      const result = await handleUpdate(update, { db: env.DB, telegram: telegramClient(env, fetchImpl), botUsername: env.BOT_USERNAME });
      return new Response(result);
    } catch (error) {
      // 200, щоб Telegram не надсилав зламане оновлення знову й знову; помилка — у журналі Cloudflare
      console.error(`Оновлення ${update?.update_id}: ${error?.stack ?? error}`);
      return new Response('error');
    }
  },
};
