import { test } from 'node:test';
import assert from 'node:assert/strict';
import { secretsPayload, WORKER_SECRETS } from '../scripts/secrets.mjs';

test('секрети в Cloudflare: лише токен і секрет вебхука, WORKER_URL та інше з .env — ні', () => {
  assert.deepEqual(WORKER_SECRETS, ['BOT_TOKEN', 'WEBHOOK_SECRET']);
  const payload = JSON.parse(secretsPayload({ BOT_TOKEN: '1:a', WEBHOOK_SECRET: 's', WORKER_URL: 'https://x', HOME: '/home' }));
  assert.deepEqual(payload, { BOT_TOKEN: '1:a', WEBHOOK_SECRET: 's' });
});

test('секрети в Cloudflare: порожнє значення — помилка з назвою, а не порожній токен у Worker', () => {
  assert.throws(() => secretsPayload({ BOT_TOKEN: '', WEBHOOK_SECRET: 's' }), /порожньо: BOT_TOKEN$/);
  assert.throws(() => secretsPayload({}), /BOT_TOKEN, WEBHOOK_SECRET/);
});
