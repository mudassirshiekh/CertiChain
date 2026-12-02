#!/usr/bin/env node
/**
 * Vercel deployment helper. The browser must see ONE origin (the session cookie is `__Host-`, SameSite=Lax),
 * so apps/web/vercel.json proxies /api/* to the API host. vercel.json cannot read environment variables,
 * so the API origin is written into the file once:
 *
 *   node scripts/vercel-config.mjs set https://your-api.example.com   write the API origin
 *   node scripts/vercel-config.mjs check                               fail unless it was set (runs on every Vercel build)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('../vercel.json', import.meta.url));
const PLACEHOLDER = 'REPLACE_WITH_API_ORIGIN';
const config = JSON.parse(readFileSync(file, 'utf8'));
const apiRule = config.rewrites.find((r) => r.source === '/api/:path*');
if (!apiRule) throw new Error('vercel.json has no /api/:path* rewrite');

function problem(origin) {
  let url;
  try {
    url = new URL(origin);
  } catch {
    return 'is not a valid URL';
  }
  if (url.protocol !== 'https:') return 'must use https';
  if (/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(url.hostname))
    return 'must not be a local address';
  if (url.pathname !== '/' || url.search || url.hash)
    return 'must be an origin only (no path, query or fragment)';
  return null;
}

const [command, value] = process.argv.slice(2);
if (command === 'set') {
  const why = value ? problem(value) : 'is missing';
  if (why) {
    console.error(
      `API origin ${why}. Example: node scripts/vercel-config.mjs set https://certichain-api.onrender.com`,
    );
    process.exit(1);
  }
  apiRule.destination = `${new URL(value).origin}/api/:path*`;
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  console.log(`vercel.json now proxies /api/* to ${new URL(value).origin}`);
} else if (command === 'check') {
  if (apiRule.destination.includes(PLACEHOLDER)) {
    console.error(
      'apps/web/vercel.json still has the API origin placeholder. Run: node apps/web/scripts/vercel-config.mjs set https://<your-api-host>  (then commit the file).',
    );
    process.exit(1);
  }
  const why = problem(new URL(apiRule.destination.replace(':path*', 'x')).origin);
  if (why) {
    console.error(`vercel.json API origin ${why}.`);
    process.exit(1);
  }
  console.log('vercel.json API origin OK');
} else {
  console.error('Usage: vercel-config.mjs set <https-origin> | check');
  process.exit(1);
}
