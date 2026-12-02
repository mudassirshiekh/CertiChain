#!/usr/bin/env node
/**
 * Pre-commit / pre-push secret audit: scans exactly the files git would stage (tracked + untracked, minus
 * .gitignore) and exits 1 on anything that looks like a credential. It never prints a secret value, only
 * the file, line and kind. Run it before every commit and push:  npm run audit:secrets
 *
 * What it knows is safe: the public Hardhat development keys (published in every Hardhat install, never
 * hold real funds), `*.example` templates and obvious placeholders.
 */
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const HARDHAT_PUBLIC_KEYS = new Set(
  [
    'ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
    '59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
    '5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a',
    '8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba',
    '47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a',
    '92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e',
    '4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356',
    '7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6',
  ].map((k) => k.toLowerCase()),
);

const files = execSync('git ls-files -co --exclude-standard -z', { maxBuffer: 1 << 28 })
  .toString()
  .split('\0')
  .filter(Boolean);

const findings = [];
const add = (file, line, kind) => findings.push(`${file}${line ? `:${line}` : ''}  ${kind}`);

const SENSITIVE_NAME =
  /(^|\/)(\.env(\.(?!example$)[^/]*)?|.*\.pem|.*\.key|.*\.p12|.*\.pfx|id_rsa.*|.*keystore.*|\.sandbox-wallets.*|.*credentials.*\.json)$/i;
const BINARY = /\.(png|jpe?g|ico|pdf|woff2?|webp|zip)$/i;
const TEST_FILE =
  /(^|\/)(test|e2e)\/|\.test\.tsx?$|\.e2e\.ts$|vitest\.config\.ts$|\/ignition\/deployments\//;
const PLACEHOLDER = /CHANGE_ME|REPLACE|YOUR_|<[^>]+>|\$\{|process\.env|example|xxxx|\.{3}/i;

for (const file of files) {
  if (SENSITIVE_NAME.test(file)) add(file, 0, 'sensitive file name');
  if (BINARY.test(file) || file === 'package-lock.json') continue;
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  const isTest = TEST_FILE.test(file);
  text.split('\n').forEach((line, i) => {
    const n = i + 1;
    for (const m of line.matchAll(/(?<![0-9a-f])(?:0x)?([0-9a-f]{64})(?![0-9a-f])/gi)) {
      const near = line.slice(Math.max(0, m.index - 60), m.index);
      if (
        /(PRIVATE_?KEY|SECRET|MNEMONIC|KEY)\W{0,4}$/i.test(near) &&
        !HARDHAT_PUBLIC_KEYS.has(m[1].toLowerCase())
      ) {
        add(file, n, 'private-key-like value');
      }
    }
    for (const m of line.matchAll(
      /postgres(?:ql)?:\/\/([^\s:'"`/]+):([^\s@'"`]+)@([^\s/'"`:]+)/g,
    )) {
      if (!/^(localhost|127\.0\.0\.1|db|postgres)$/.test(m[3]) && !PLACEHOLDER.test(m[2])) {
        add(file, n, 'database URL with password');
      }
    }
    if (
      /AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|sk-[A-Za-z0-9]{30,}|xox[bp]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(
        line,
      )
    ) {
      add(file, n, 'provider token or PEM key');
    }
    if (!isTest) {
      const m = line.match(
        /\b(SMTP_PASSWORD|SMTP_USER|[A-Z_]*(?:SECRET|PASSWORD|API_KEY|TOKEN))\s*[=:]\s*['"]?([^\s'",#]{8,})/,
      );
      // A property access such as `file.etherscanApiKey` is code, not a literal secret
      const isCode =
        /^(z\.|env\.|optional)/.test(m?.[2] ?? '') || /^[\w$]+(\.[\w$]+)+$/.test(m?.[2] ?? '');
      if (m && !PLACEHOLDER.test(m[2]) && !isCode) add(file, n, `${m[1]} has a literal value`);
    }
  });
}

if (findings.length) {
  console.error(
    `Secret audit FAILED (${findings.length}). Values are never printed:\n  ${findings.join('\n  ')}`,
  );
  process.exit(1);
}
console.log(
  `Secret audit passed: ${files.length} files that git would stage, no credentials found.`,
);
