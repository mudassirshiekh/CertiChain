import { expect, type Page, test } from '@playwright/test';
import { id as keccakLabel, Wallet } from 'ethers';
import { uid } from './support';

/**
 * The whole password workflow in a real browser against the real API and database (isolated test
 * account). MetaMask is a SIMULATED injected provider that signs with a local test key.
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

const toast = (page: Page, text: string | RegExp) =>
  page.locator('[data-sonner-toast]').filter({ hasText: text });

async function passwordLogin(page: Page, email: string, password: string) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

test('MetaMask sign-up, set password, password login, change password, unlink wallet', async ({
  page,
}) => {
  const tag = uid();
  const name = `Wilma Wallet ${tag}`;
  const accountEmail = `wilma.${tag}@example.com`;
  const contactEmail = `office.${tag}@example.com`; // a different address on purpose
  const first = `First-${tag}-pass-1`;
  const second = `Second-${tag}-pass-2`;
  await installSimulatedMetaMask(page, testWallet());

  // 1. MetaMask sign-up
  await page.goto('/register');
  await page.getByLabel('Institution name').fill(`Password College ${tag}`);
  await page.getByLabel('Contact email').fill(contactEmail);
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Work email').fill(accountEmail);
  await page.getByRole('tab', { name: 'MetaMask wallet' }).click();
  await page.getByRole('button', { name: 'Create account with MetaMask' }).click();
  await expect(page).toHaveURL(new RegExp('/dashboard$'));

  // 2. Set a password: tells you which email to use, confirms success, panel switches to "change"
  await page.goto('/settings');
  await expect(page.getByText(accountEmail, { exact: true }).first()).toBeVisible();
  await page.getByLabel('New password', { exact: true }).fill(first);
  await page.getByLabel('Confirm password').fill(`${first}x`);
  await page.getByRole('button', { name: 'Set password' }).click();
  await expect(page.getByText('Passwords do not match')).toBeVisible();
  await page.getByLabel('Confirm password').fill(first);
  await page.getByRole('button', { name: 'Set password' }).click();
  await expect(toast(page, 'Password set successfully.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change password' })).toBeVisible();

  // 3. Log out; the contact email is NOT the login email and says so; the account email works at once
  await signOut(page, new RegExp(name));
  await passwordLogin(page, contactEmail, first);
  await expect(page.getByRole('alert').first()).toContainText('Invalid email or password');
  await expect(page.getByText(/not the institution contact/)).toBeVisible();
  await passwordLogin(page, accountEmail, first);
  await expect(page).toHaveURL(new RegExp('/dashboard$'));

  // 4. Change password: wrong current password, then success; old password stops working
  await page.goto('/settings');
  await page.getByLabel('Current password').fill(`${first}-wrong`);
  await page.getByLabel('New password', { exact: true }).fill(second);
  await page.getByLabel('Confirm new password').fill(second);
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByText('Current password is incorrect').first()).toBeVisible();
  await expect(toast(page, /Password not changed/)).toBeVisible();
  await page.getByLabel('Current password').fill(first);
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(toast(page, 'Password changed successfully.')).toBeVisible();

  await signOut(page, new RegExp(name));
  await passwordLogin(page, accountEmail, first);
  await expect(page.getByRole('alert').first()).toContainText('Invalid email or password');
  await passwordLogin(page, accountEmail, second);
  await expect(page).toHaveURL(new RegExp('/dashboard$'));

  // 5. With a password set, the wallet can be unlinked, and the password still signs in
  await page.goto('/settings');
  await expect(page.getByRole('button', { name: 'Unlink' })).toBeEnabled();
  await page.getByRole('button', { name: 'Unlink' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Unlink wallet' }).click();
  await expect(page.getByText(/No wallets linked yet/)).toBeVisible();
  await signOut(page, new RegExp(name));
  await passwordLogin(page, accountEmail, second);
  await expect(page).toHaveURL(new RegExp('/dashboard$'));
});

test('a MetaMask-only account cannot unlink its only wallet until it has a password', async ({
  page,
}) => {
  const tag = uid();
  const email = `only.${tag}@example.com`;
  await installSimulatedMetaMask(page, testWallet());
  await page.goto('/register');
  await page.getByLabel('Institution name').fill(`Wallet Only ${tag}`);
  await page.getByLabel('Contact email').fill(`office.${tag}@example.com`);
  await page.getByLabel('Full name').fill(`Olga Only ${tag}`);
  await page.getByLabel('Work email').fill(email);
  await page.getByRole('tab', { name: 'MetaMask wallet' }).click();
  await page.getByRole('button', { name: 'Create account with MetaMask' }).click();
  await expect(page).toHaveURL(new RegExp('/dashboard$'));

  await page.goto('/settings');
  await expect(page.getByRole('button', { name: 'Unlink' })).toBeDisabled();
  await expect(page.getByRole('note')).toContainText('only way to sign in');

  // After the password exists the wallet becomes unlinkable
  const pw = `Only-${tag}-pass-1`;
  await page.getByLabel('New password', { exact: true }).fill(pw);
  await page.getByLabel('Confirm password').fill(pw);
  await page.getByRole('button', { name: 'Set password' }).click();
  await expect(toast(page, 'Password set successfully.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Unlink' })).toBeEnabled();
});
