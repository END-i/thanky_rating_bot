// Секрети з .env — у Cloudflare: лише ті, що потрібні Worker (решта .env — для скриптів на цьому комп'ютері).
// npm run secrets
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const WORKER_SECRETS = ['BOT_TOKEN', 'WEBHOOK_SECRET'];

/** JSON для `wrangler secret bulk`; порожнього секрету в Cloudflare бути не може. */
export function secretsPayload(env) {
  const missing = WORKER_SECRETS.filter((key) => !env[key]);
  if (missing.length) throw new Error(`У .env порожньо: ${missing.join(', ')}`);
  return JSON.stringify(Object.fromEntries(WORKER_SECRETS.map((key) => [key, env[key]])));
}

/* node:coverage ignore next 4 */
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { status } = spawnSync('npx', ['wrangler', 'secret', 'bulk'], { input: secretsPayload(process.env), stdio: ['pipe', 'inherit', 'inherit'] });
  process.exit(status ?? 1);
}
