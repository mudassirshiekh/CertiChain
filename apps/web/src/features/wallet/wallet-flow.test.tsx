import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Eip1193Provider } from '@/lib/wallet';
import { renderApp } from '@/test/render';
import { API, apiError, meFixture, mockMe, server } from '@/test/server';
import { timing } from './timing';

/**
 * SIMULATED wallets: end-to-end sign-in behaviour (unregistered wallets, silent prompts, the
 * MetaMask app route, network failures). No real extension or phone is involved.
 */
const connectMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/metamaskConnect', () => ({ connectWithMetaMaskMobile: connectMock }));

const MM_ADDRESS = `0x${'ab'.repeat(20)}`;
const APP_ADDRESS = `0x${'ee'.repeat(20)}`;
const SIGNATURE = `0x${'12'.repeat(65)}`;

function makeProvider(address: string, holdSignature = false) {
  const calls: string[] = [];
  let release: (() => void) | undefined;
  const provider = {
    isMetaMask: true,
    async request({ method }: { method: string }) {
      calls.push(method);
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [address];
      if (method === 'eth_chainId') return '0x61';
      if (method === 'personal_sign') {
        if (holdSignature) await new Promise<void>((resolve) => (release = resolve));
        return SIGNATURE;
      }
      return null;
    },
    on() {},
    removeListener() {},
  } as unknown as Eip1193Provider;
  return { provider, calls, release: () => release?.() };
}

function mockApi() {
  const challenges: unknown[] = [];
  const logins: unknown[] = [];
  server.use(
    http.get(API('/api/auth/wallet/config'), () =>
      HttpResponse.json({
        chainIds: [97, 31337],
        defaultChainId: 97,
        challengeTtlSeconds: 300,
        recentAuthMinutes: 15,
      }),
    ),
    http.post(API('/api/auth/wallet/challenge'), async ({ request }) => {
      challenges.push(await request.json());
      return HttpResponse.json({ message: 'sign me', expiresAt: '' }, { status: 201 });
    }),
    http.post(API('/api/auth/wallet/login'), async ({ request }) => {
      logins.push(await request.json());
      const me = meFixture();
      mockMe(me);
      return HttpResponse.json(me);
    }),
    http.get(API('/api/certificates'), () =>
      HttpResponse.json({ data: [], page: 1, pageSize: 20, total: 0 }),
    ),
    http.get(API('/api/templates'), () => HttpResponse.json({ data: [] })),
  );
  return { challenges, logins };
}

afterEach(() => {
  timing.slowAfterMs = 12_000;
  delete window.ethereum;
  connectMock.mockReset();
});

const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('wallet sign-in flow (simulated)', () => {
  it('offers sign-up or account linking when the wallet has no account', async () => {
    mockMe(null);
    mockApi();
    server.use(
      http.post(API('/api/auth/wallet/login'), () =>
        apiError(401, 'WALLET_NOT_LINKED', 'No CertiChain account uses this wallet.'),
      ),
    );
    window.ethereum = makeProvider(MM_ADDRESS).provider;

    const { user, router } = renderApp('/login');
    await user.click(await screen.findByRole('button', { name: 'Sign in with MetaMask' }));
    expect(await screen.findByText(/isn’t linked to a CertiChain account yet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create an institution account' })).toHaveAttribute(
      'href',
      '/register?method=wallet',
    );
    await user.click(screen.getByRole('button', { name: /sign in, then link this wallet/ }));
    expect(screen.getByText(/take you to Settings/)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });

  it('opens sign-up with the MetaMask option already selected', async () => {
    mockMe(null);
    mockApi();
    window.ethereum = makeProvider(MM_ADDRESS).provider;
    renderApp('/register?method=wallet');
    expect(await screen.findByRole('tab', { name: 'MetaMask wallet' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('lets the user cancel a silent wallet prompt, and ignores its late answer', async () => {
    mockMe(null);
    const api = mockApi();
    timing.slowAfterMs = 30;
    const stuck = makeProvider(MM_ADDRESS, true);
    window.ethereum = stuck.provider;

    const { user } = renderApp('/login?next=%2Fcertificates');
    await user.click(await screen.findByRole('button', { name: 'Sign in with MetaMask' }));
    expect(await screen.findByText(/Nothing happening\?/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Sign in with MetaMask' })).toBeEnabled();

    stuck.release(); // MetaMask finally answers the cancelled prompt
    await later(100);
    expect(api.logins).toEqual([]); // the stale signature is never used
    expect(api.challenges).toHaveLength(1);
  });

  it('switches from a silent extension to the MetaMask app and signs in exactly once', async () => {
    mockMe(null);
    const api = mockApi();
    timing.slowAfterMs = 30;
    const stuck = makeProvider(MM_ADDRESS, true);
    const app = makeProvider(APP_ADDRESS);
    window.ethereum = stuck.provider;
    connectMock.mockResolvedValue(app.provider);

    const { user } = renderApp('/login?next=%2Fcertificates');
    await user.click(await screen.findByRole('button', { name: 'Sign in with MetaMask' }));
    await user.click(await screen.findByRole('button', { name: 'Use the MetaMask app' }));
    expect(await screen.findByRole('heading', { name: 'Certificates' })).toBeInTheDocument();
    expect(connectMock).toHaveBeenCalledWith(97);
    expect(app.calls).toContain('personal_sign');

    stuck.release();
    await later(100);
    expect(api.logins).toHaveLength(1);
  });

  it('shows the MetaMask app route even when the extension is installed, and recovers from a decline', async () => {
    mockMe(null);
    mockApi();
    window.ethereum = makeProvider(MM_ADDRESS).provider;
    connectMock.mockRejectedValue(Object.assign(new Error('closed'), { code: 4001 }));
    const { user } = renderApp('/login');
    await user.click(
      await screen.findByRole('button', { name: /Extension not working\? Use the MetaMask app/ }),
    );
    expect(await screen.findByText('You cancelled the request in MetaMask.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in with MetaMask' })).toBeEnabled();
  });

  it('explains network failures instead of hanging', async () => {
    mockMe(null);
    mockApi();
    server.use(http.post(API('/api/auth/wallet/login'), () => HttpResponse.error()));
    window.ethereum = makeProvider(MM_ADDRESS).provider;
    const { user } = renderApp('/login');
    await user.click(await screen.findByRole('button', { name: 'Sign in with MetaMask' }));
    expect(
      await screen.findByText('Could not reach CertiChain. Check your connection.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in with MetaMask' })).toBeEnabled();
  });

  it('sends a platform admin to the admin home after a wallet sign-in', async () => {
    mockMe(null);
    mockApi();
    const admin = meFixture({ role: 'PLATFORM_ADMIN' }, null);
    server.use(
      http.post(API('/api/auth/wallet/login'), () => {
        mockMe(admin);
        return HttpResponse.json(admin);
      }),
      http.get(API('/api/admin/institutions'), () =>
        HttpResponse.json({ data: [], page: 1, pageSize: 20, total: 0 }),
      ),
    );
    window.ethereum = makeProvider(MM_ADDRESS).provider;
    const { user, router } = renderApp('/login');
    await user.click(await screen.findByRole('button', { name: 'Sign in with MetaMask' }));
    await screen.findByRole('heading', { name: 'Institutions' });
    expect(router.state.location.pathname).toBe('/admin/institutions');
  });
});
