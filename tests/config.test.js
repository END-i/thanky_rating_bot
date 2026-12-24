import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { WORKER_SECRETS } from '../scripts/secrets.mjs';
import { COMMANDS } from '../scripts/setup.mjs';
import { HELP } from '../src/bot.js';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
// у wrangler.jsonc коментарі лише цілими рядками
const wrangler = JSON.parse(read('wrangler.jsonc').replace(/^\s*\/\/.*$/gm, ''));
const pkg = JSON.parse(read('package.json'));

test('wrangler.jsonc: точка входу, база DB з міграціями, ім\'я бота, справжній id бази', () => {
  assert.ok(existsSync(new URL(wrangler.main, root)), wrangler.main);
  const [db] = wrangler.d1_databases;
  assert.equal(db.binding, 'DB');
  assert.match(db.database_id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.notEqual(db.database_id, '00000000-0000-0000-0000-000000000000', 'id з `wrangler d1 create`, а не заглушка');
  assert.ok(existsSync(new URL(`${db.migrations_dir}/`, root)));
  assert.match(wrangler.vars.BOT_USERNAME, /^\w{5,32}$/, 'без @');
  assert.match(wrangler.compatibility_date, /^\d{4}-\d{2}-\d{2}$/);
});

test('секрети: не у wrangler.jsonc, .env і .dev.vars — не в git, .env.example — з усіма полями й без значень', () => {
  for (const key of WORKER_SECRETS) assert.equal(wrangler.vars[key], undefined, `${key} — секрет, не vars`);
  const ignored = read('.gitignore').split('\n');
  for (const file of ['.env', '.dev.vars', '.wrangler/', 'node_modules/']) assert.ok(ignored.includes(file), file);
  const example = Object.fromEntries(read('.env.example').split('\n').filter((l) => /^\w+=/.test(l)).map((l) => l.split('=')));
  assert.deepEqual(Object.keys(example).sort(), [...WORKER_SECRETS, 'WORKER_URL'].sort());
  for (const [key, value] of Object.entries(example)) assert.equal(value, '', `${key}: у прикладі не має бути значення`);
});

test('міграції: нумеровані по черзі, без пропусків', () => {
  const files = readdirSync(new URL('migrations/', root)).filter((f) => f.endsWith('.sql')).sort();
  assert.ok(files.length >= 1);
  files.forEach((f, i) => assert.match(f, new RegExp(`^${String(i + 1).padStart(4, '0')}_[a-z0-9_]+\\.sql$`), f));
});

test('команди: ті самі в меню Telegram, у /help і в README', () => {
  const readme = read('README.md');
  for (const { command, description } of COMMANDS) {
    assert.match(HELP, new RegExp(`/${command}\\b`), `/help без /${command}`);
    assert.match(readme, new RegExp(`\`/${command}`), `README без /${command}`);
    assert.ok(description.length >= 3 && description.length <= 256, 'опис команди — 3–256 символів (Telegram)');
    assert.match(command, /^[a-z0-9_]{1,32}$/, 'команда — до 32 символів a–z, 0–9, _ (Telegram)');
  }
});

test('package.json: скрипти з README існують, Node — той, що в CI', () => {
  for (const script of ['test', 'test:coverage', 'test:e2e', 'deploy', 'db:migrate', 'secrets', 'setup']) assert.ok(pkg.scripts[script], script);
  for (const [, script] of read('README.md').matchAll(/npm run ([\w:-]+)/g)) assert.ok(pkg.scripts[script], `README: npm run ${script}`);
  assert.equal(read('.node-version').trim(), '24');
  assert.match(pkg.engines.node, />=24/);
  assert.match(read('.github/workflows/ci.yml'), /node-version-file: \.node-version/);
});
