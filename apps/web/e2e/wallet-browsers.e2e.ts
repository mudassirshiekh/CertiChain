import { expect, type Page, test } from '@playwright/test';
import { id as keccakLabel, Wallet } from 'ethers';
import { uid } from './support';

/**
 * Cross-engine wallet regression (Chromium, Edge channel, Firefox, WebKit/Safari, mobile emulation).
 *
 * SIMULATED: these tests inject fake EIP-1193 / EIP-6963 providers into real browser ENGINES. They
 * prove CertiChain's provider discovery, selection and fallback UI behave the same in each engine.
 * They do NOT run the real MetaMask or Phantom extensions, which Playwright cannot load in
 * Firefox/WebKit. Real-extension steps are listed in docs/implementation/progress.md.
 */

interface Spy {
  phantom: string[];
  metamask: string[];
}
declare global {
  interface Window {
    __spy: Spy;
  }
}

/** Phantom owns `window.ethereum` (claiming isMetaMask, like the real one); MetaMask announces via EIP-6963. */
async function installTwoWallets(page: Page, wallet: Wallet, chainId = 31337) {
  await page.exposeFunction('__e2eSignMessage', (message: string) => wallet.signMessage(message));
  await page.addInitScript(
    ({ address, phantomAddress, chainHex }) => {
      const toText = (hex: string) =>
        new TextDecoder().decode(
          Uint8Array.from(hex.slice(2).match(/../g) ?? [], (b) => parseInt(b, 16)),
        );
      const sign = (window as unknown as { __e2eSignMessage: (m: string) => Promise<string> })
        .__e2eSignMessage;
      const spy: Spy = { phantom: [], metamask: [] };
      window.__spy = spy;
      const make = (name: keyof Spy, account: string, flags: Record<string, boolean>) => ({
        ...flags,
        async request({ method, params }: { method: string; params?: unknown[] }) {
          spy[name].push(method);
          switch (method) {
            case 'eth_requestAccounts':
            case 'eth_accounts':
              return [account];
            case 'eth_chainId':
              return chainHex;
            case 'personal_sign':
              return sign(toText(String(params![0])));
            default:
              return null;
          }
        },
        on() {},
        removeListener() {},
      });
      const phantom = make('phantom', phantomAddress, { isMetaMask: true, isPhantom: true });
      const metamask = make('metamask', address, { isMetaMask: true });
      (window as unknown as { ethereum: unknown }).ethereum = phantom;
      const announce = () => {
        for (const [rdns, name, provider] of [
          ['app.phantom', 'Phantom', phantom],
          ['io.metamask', 'MetaMask', metamask],
        ] as const) {
          window.dispatchEvent(
            new CustomEvent('eip6963:announceProvider', {
              detail: { info: { uuid: rdns, name, icon: '', rdns }, provider },
            }),
          );
        }
      };
      window.addEventListener('eip6963:requestProvider', announce);
    },
    {
      address: wallet.address.toLowerCase(),
      phantomAddress: `0x${'cd'.repeat(20)}`,
      chainHex: `0x${chainId.toString(16)}`,
    },
  );
}

const testWallet = () => new Wallet(keccakLabel(`certichain-e2e-browser-wallet:${uid(12)}`));

test('Phantom and MetaMask installed: sign-up signs with MetaMask and never calls Phantom', async ({
  page,
}) => {
  const tag = uid();
  await installTwoWallets(page, testWallet());

  await page.goto('/register');
  await page.getByLabel('Institution name').fill(`Browser Institute ${tag}`);
  await page.getByLabel('Contact email').fill(`office.${tag}@example.com`);
  await page.getByLabel('Full name').fill(`Bruno Browser ${tag}`);
  await page.getByLabel('Work email').fill(`bruno.${tag}@example.com`);
  await page.getByRole('tab', { name: 'MetaMask wallet' }).click();
  await page.getByRole('button', { name: 'Create account with MetaMask' }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  const spy = await page.evaluate(() => window.__spy);
  expect(spy.metamask).toContain('personal_sign');
  expect(spy.phantom).toEqual([]);
});

test('no wallet in this browser: explains it and offers the MetaMask app route', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/login');
  await expect(page.getByText(/MetaMask isn’t available in this browser/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect with the MetaMask app' })).toBeEnabled();
  await expect(page.getByRole('link', { name: /Install MetaMask/ })).toHaveAttribute(
    'href',
    'https://metamask.io/download/',
  );
  // Password sign-in is untouched
  await expect(page.getByLabel('Email')).toBeVisible();
  expect(errors).toEqual([]);
});

test('only Phantom installed: says MetaMask is needed and does not touch Phantom', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const calls: string[] = [];
    (window as unknown as { __phantomCalls: string[] }).__phantomCalls = calls;
    (window as unknown as { ethereum: unknown }).ethereum = {
      isMetaMask: true,
      isPhantom: true,
      async request({ method }: { method: string }) {
        calls.push(method);
        return null;
      },
      on() {},
      removeListener() {},
    };
  });
  await page.goto('/login');
  await expect(page.getByText(/We found Phantom, which can’t be used here/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect with the MetaMask app' })).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as { __phantomCalls: string[] }).__phantomCalls),
  ).toEqual([]);
});

test('unregistered wallet: offers sign-up, and the sign-up page opens on the MetaMask option', async ({
  page,
}) => {
  await installTwoWallets(page, testWallet());
  await page.goto('/login');
  await page.getByRole('button', { name: 'Sign in with MetaMask' }).click();

  // One click got us here: connected, on a supported network, signed. The server found no account.
  await expect(page.getByText(/isn’t linked to a CertiChain account yet/)).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
  await page.getByRole('link', { name: 'Create an institution account' }).click();

  await expect(page).toHaveURL(/\/register\?method=wallet$/);
  await expect(page.getByRole('tab', { name: 'MetaMask wallet' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const spy = await page.evaluate(() => window.__spy);
  expect(spy.phantom).toEqual([]);
});
