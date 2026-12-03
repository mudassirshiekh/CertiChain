import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  discoverWallets,
  isGenuineMetaMask,
  selectMetaMask,
  type AnnouncedWallet,
  type Eip1193Provider,
} from '@/lib/wallet';
import { renderApp } from '@/test/render';
import { API, meFixture, mockMe, server } from '@/test/server';

// MetaMask Connect (app deep link / QR) cannot run in jsdom: it is replaced by a controllable stand-in
const connectMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/metamaskConnect', () => ({ connectWithMetaMaskMobile: connectMock }));

/**
 * SIMULATED wallets (multi-wallet and browser-environment scenarios). No real extension or phone
 * is involved: each provider is an in-test EIP-1193 object that records what the app asked it to do.
 * Real-extension checks are listed in docs/implementation/progress.md.
 */
const MM_ADDRESS = `0x${'ab'.repeat(20)}`;
const PHANTOM_ADDRESS = `0x${'cd'.repeat(20)}`;
const SIGNATURE = `0x${'12'.repeat(65)}`;

type Flags = Record<string, boolean>;

function makeProvider(address: string, flags: Flags = {}) {
  const calls: string[] = [];
  const provider = {
    ...flags,
    async request({ method }: { method: string }) {
      calls.push(method);
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [address];
      if (method === 'eth_chainId') return '0x61';
      if (method === 'personal_sign') return SIGNATURE;
      return null;
    },
    on() {},
    removeListener() {},
  } as unknown as Eip1193Provider;
  return { provider, calls };
}

const announce = (provider: Eip1193Provider, rdns: string, name = rdns) =>
  window.dispatchEvent(
    new CustomEvent('eip6963:announceProvider', {
      detail: { info: { uuid: rdns, name, icon: '', rdns }, provider },
    }),
  );

/** Wallets that answer the page's `eip6963:requestProvider` call, like real extensions do. */
function installAnnouncers(wallets: { provider: Eip1193Provider; rdns: string; name: string }[]) {
  const respond = () => wallets.forEach((w) => announce(w.provider, w.rdns, w.name));
  window.addEventListener('eip6963:requestProvider', respond);
  return () => window.removeEventListener('eip6963:requestProvider', respond);
}

const walletConfig = {
  chainIds: [97, 31337],
  defaultChainId: 97,
  challengeTtlSeconds: 300,
  recentAuthMinutes: 15,
};

function mockWalletApi() {
  const challenges: { address: string }[] = [];
  server.use(
    http.get(API('/api/auth/wallet/config'), () => HttpResponse.json(walletConfig)),
    http.post(API('/api/auth/wallet/challenge'), async ({ request }) => {
      challenges.push((await request.json()) as { address: string });
      return HttpResponse.json({ message: 'sign me', expiresAt: '' }, { status: 201 });
    }),
    http.post(API('/api/auth/wallet/login'), () => {
      const me = meFixture();
      mockMe(me);
      return HttpResponse.json(me);
    }),
    http.get(API('/api/certificates'), () =>
      HttpResponse.json({ data: [], page: 1, pageSize: 20, total: 0 }),
    ),
    http.get(API('/api/templates'), () => HttpResponse.json({ data: [] })),
  );
  return challenges;
}

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  delete window.ethereum;
  connectMock.mockReset();
});

describe('provider selection (simulated wallets)', () => {
  it('never treats wallets that set isMetaMask for compatibility as MetaMask', () => {
    for (const flag of ['isPhantom', 'isBraveWallet', 'isCoinbaseWallet', 'isRabby', 'isTrust']) {
      expect(
        isGenuineMetaMask(
          makeProvider(PHANTOM_ADDRESS, { isMetaMask: true, [flag]: true }).provider,
        ),
      ).toBe(false);
    }
    expect(isGenuineMetaMask(makeProvider(MM_ADDRESS, { isMetaMask: true }).provider)).toBe(true);
    expect(isGenuineMetaMask(makeProvider(MM_ADDRESS, {}).provider)).toBe(false);
    expect(isGenuineMetaMask(null)).toBe(false);
  });

  it('prefers MetaMask’s EIP-6963 announcement over a legacy window.ethereum that is Phantom', () => {
    const phantom = makeProvider(PHANTOM_ADDRESS, { isMetaMask: true, isPhantom: true }).provider;
    const metamask = makeProvider(MM_ADDRESS, { isMetaMask: true }).provider;
    const announced: AnnouncedWallet[] = [
      { uuid: 'p', name: 'Phantom', rdns: 'app.phantom', provider: phantom },
      { uuid: 'm', name: 'MetaMask', rdns: 'io.metamask', provider: metamask },
    ];
    expect(selectMetaMask(announced, phantom)).toBe(metamask);
    // Announcement order must not matter
    expect(selectMetaMask([...announced].reverse(), phantom)).toBe(metamask);
  });

  it('picks MetaMask out of a legacy multi-provider array, and ignores Phantom-only pages', () => {
    const phantom = makeProvider(PHANTOM_ADDRESS, { isMetaMask: true, isPhantom: true }).provider;
    const metamask = makeProvider(MM_ADDRESS, { isMetaMask: true }).provider;
    const multi = Object.assign(makeProvider(PHANTOM_ADDRESS, { isMetaMask: true }).provider, {
      providers: [phantom, metamask],
    });
    expect(selectMetaMask([], multi)).toBe(metamask);
    expect(selectMetaMask([], phantom)).toBeNull();
    expect(selectMetaMask([], undefined)).toBeNull();
  });

  it('waits for a late MetaMask announcement instead of falling back to Phantom', async () => {
    const phantom = makeProvider(PHANTOM_ADDRESS, { isMetaMask: true, isPhantom: true });
    const metamask = makeProvider(MM_ADDRESS, { isMetaMask: true });
    window.ethereum = phantom.provider;
    const early =
      (window.ethereum, [{ provider: phantom.provider, rdns: 'app.phantom', name: 'Phantom' }]);
    cleanup = installAnnouncers(early);
    setTimeout(() => announce(metamask.provider, 'io.metamask', 'MetaMask'), 150);
    const found = await discoverWallets(1000);
    expect(found.metamask).toBe(metamask.provider);
    expect(found.others).toContain('Phantom');
  });

  it('reports other wallets when MetaMask is missing, without selecting them', async () => {
    const phantom = makeProvider(PHANTOM_ADDRESS, { isMetaMask: true, isPhantom: true });
    window.ethereum = phantom.provider;
    const found = await discoverWallets(60);
    expect(found.metamask).toBeNull();
    expect(found.others).toEqual(['Phantom']);
    expect(phantom.calls).toEqual([]);
  });

  it('adopts MetaMask when it appears after a slow extension start (mobile in-app browsers)', async () => {
    const metamask = makeProvider(MM_ADDRESS, { isMetaMask: true });
    setTimeout(() => {
      window.ethereum = metamask.provider;
      window.dispatchEvent(new Event('ethereum#initialized'));
    }, 100);
    expect((await discoverWallets(1000)).metamask).toBe(metamask.provider);
  });
});

describe('sign-in with several wallets installed (simulated)', () => {
  it('signs with MetaMask even when Phantom owns window.ethereum', async () => {
    mockMe(null);
    const challenges = mockWalletApi();
    const phantom = makeProvider(PHANTOM_ADDRESS, { isMetaMask: true, isPhantom: true });
    const metamask = makeProvider(MM_ADDRESS, { isMetaMask: true });
    window.ethereum = phantom.provider;
    cleanup = installAnnouncers([
      { provider: phantom.provider, rdns: 'app.phantom', name: 'Phantom' },
      { provider: metamask.provider, rdns: 'io.metamask', name: 'MetaMask' },
    ]);

    const { user } = renderApp('/login?next=%2Fcertificates');
    await user.click(await screen.findByRole('button', { name: 'Sign in with MetaMask' }));
    expect(await screen.findByRole('heading', { name: 'Certificates' })).toBeInTheDocument();

    expect(metamask.calls).toEqual([
      'eth_requestAccounts',
      'eth_chainId',
      'eth_accounts',
      'eth_chainId',
      'wallet_getPermissions',
      'personal_sign',
    ]);
    expect(phantom.calls).toEqual([]); // Phantom is never asked for anything
    expect(challenges).toEqual([{ address: MM_ADDRESS, chainId: 97, purpose: 'LOGIN' }]);
  });

  it('tells Phantom-only visitors that MetaMask is needed and offers the app/QR route', async () => {
    mockMe(null);
    mockWalletApi();
    const phantom = makeProvider(PHANTOM_ADDRESS, { isMetaMask: true, isPhantom: true });
    window.ethereum = phantom.provider;
    renderApp('/login');

    expect(
      await screen.findByText(/We found Phantom, which can’t be used here/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect with the MetaMask app' })).toBeEnabled();
    expect(screen.getByRole('link', { name: /Install MetaMask/ })).toBeInTheDocument();
    expect(phantom.calls).toEqual([]);
  });
});

describe('browsers without the extension: MetaMask Connect fallback (simulated)', () => {
  it('connects through MetaMask Connect and signs with that provider only', async () => {
    mockMe(null);
    const challenges = mockWalletApi();
    const mobile = makeProvider(MM_ADDRESS, { isMetaMask: true });
    const phantom = makeProvider(PHANTOM_ADDRESS, { isMetaMask: true, isPhantom: true });
    window.ethereum = phantom.provider;
    connectMock.mockResolvedValue(mobile.provider);

    const { user } = renderApp('/login?next=%2Fcertificates');
    await user.click(await screen.findByRole('button', { name: 'Connect with the MetaMask app' }));
    expect(await screen.findByRole('heading', { name: 'Certificates' })).toBeInTheDocument();

    expect(connectMock).toHaveBeenCalledWith(97);
    expect(mobile.calls).toContain('personal_sign');
    expect(phantom.calls).toEqual([]);
    expect(challenges[0]).toEqual({ address: MM_ADDRESS, chainId: 97, purpose: 'LOGIN' });
  });

  it('shows a plain-language error when the mobile connection fails or is declined', async () => {
    mockMe(null);
    mockWalletApi();
    connectMock.mockRejectedValue(Object.assign(new Error('declined'), { code: 4001 }));

    const { user } = renderApp('/login');
    await user.click(await screen.findByRole('button', { name: 'Connect with the MetaMask app' }));
    expect(await screen.findByText('You cancelled the request in MetaMask.')).toBeInTheDocument();
    // The user can try again
    expect(screen.getByRole('button', { name: 'Connect with the MetaMask app' })).toBeEnabled();
  });
});
