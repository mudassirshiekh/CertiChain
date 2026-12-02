import { expect, type Page, test } from '@playwright/test';
import { id as keccakLabel, Wallet } from 'ethers';
import { E2E } from './config';
import { uid } from './support';

/**
 * SIMULATED MetaMask: an injected EIP-1193 provider whose signatures come from a deterministic
 * local test key held by the test runner. The real API verifies these real signatures, but this
 * is NOT the MetaMask browser extension (see docs/implementation/progress.md for manual testing).
 */
async function installSimulatedMetaMask(page: Page, wallet: Wallet, chainId = 31337) {
  await page.exposeFunction('__e2eSignMessage', (message: string) => wallet.signMessage(message));
  await page.addInitScript(
    ({ address, chainHex }) => {
      const bytesToText = (hex: string) =>
        new TextDecoder().decode(
          Uint8Array.from(hex.slice(2).match(/../g) ?? [], (b) => parseInt(b, 16)),
        );
      const sign = (window as unknown as { __e2eSignMessage: (m: string) => Promise<string> })
        .__e2eSignMessage;
      (window as unknown as { ethereum: unknown }).ethereum = {
        isMetaMask: true,
        async request({ method, params }: { method: string; params?: unknown[] }) {
          switch (method) {
            case 'eth_requestAccounts':
            case 'eth_accounts':
              return [address];
            case 'eth_chainId':
              return chainHex;
            case 'personal_sign':
              return sign(bytesToText(String(params![0])));
            case 'wallet_revokePermissions':
              return null;
            default:
              throw Object.assign(new Error(`Unsupported in the simulated wallet: ${method}`), {
                code: 4200,
              });
          }
        },
        on() {},
        removeListener() {},
      };
    },
    { address: wallet.address.toLowerCase(), chainHex: `0x${chainId.toString(16)}` },
  );
}

const testWallet = () => new Wallet(keccakLabel(`certichain-e2e-wallet:${uid(12)}`));

async function signOut(page: Page, name: RegExp) {
  await page.getByRole('button', { name }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);
}

test('wallet sign-up creates a pending institution, then signs in with MetaMask only', async ({
  page,
}) => {
  const tag = uid();
  const wallet = testWallet();
  await installSimulatedMetaMask(page, wallet);

  await page.goto('/register');
  await page.getByLabel('Institution name').fill(`Wallet Institute ${tag}`);
  await page.getByLabel('Contact email').fill(`office.${tag}@example.com`);
  await page.getByLabel('Full name').fill(`Wanda Wallet ${tag}`);
  await page.getByLabel('Work email').fill(`wanda.${tag}@example.com`);
  await page.getByRole('tab', { name: 'MetaMask wallet' }).click();
  await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Create account with MetaMask' }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByText(/awaiting approval/i).first()).toBeVisible();

  await signOut(page, new RegExp(`Wanda Wallet ${tag}`));

  // Wallet-only account: no password fallback
  await page.getByLabel('Email').fill(`wanda.${tag}@example.com`);
  await page.getByLabel('Password').fill('any-password-at-all');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Invalid email or password');

  await page.getByRole('button', { name: 'Sign in with MetaMask' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Wanda');
});

test('a password account links a wallet in Settings, signs in with it, then unlinks it', async ({
  page,
  request,
}) => {
  const tag = uid();
  const email = `paula.${tag}@example.com`;
  const password = `E2e-${tag}-password`;
  const created = await request.post('/api/auth/register', {
    headers: { Origin: E2E.webUrl },
    data: {
      institution: { name: `Linking College ${tag}`, contactEmail: `office.${tag}@example.com` },
      admin: { name: `Paula Password ${tag}`, email, password },
    },
  });
  expect(created.status(), await created.text()).toBe(201);

  const wallet = testWallet();
  await installSimulatedMetaMask(page, wallet);
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.goto('/settings');
  await expect(page.getByText(/No wallets linked yet/)).toBeVisible();
  await page.getByRole('button', { name: 'Link a MetaMask wallet' }).click();
  const short = `${wallet.address.slice(0, 6)}…${wallet.address.slice(-4)}`.toLowerCase();
  await expect(page.getByText(short, { exact: true })).toBeVisible();

  await signOut(page, new RegExp(`Paula Password ${tag}`));
  await page.getByRole('button', { name: 'Sign in with MetaMask' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.goto('/settings');
  await expect(page.getByText('This session')).toBeVisible();
  await page.getByRole('button', { name: 'Unlink' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Unlink wallet' }).click();
  await expect(page.getByText(/No wallets linked yet/)).toBeVisible();
});
