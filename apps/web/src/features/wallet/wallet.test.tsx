import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it } from 'vitest';
import {
  addChainParams,
  discoverMetaMask,
  signMessage,
  switchChain,
  toWalletError,
  type Eip1193Provider,
} from '@/lib/wallet';
import { renderApp } from '@/test/render';
import { API, apiError, meFixture, mockMe, server } from '@/test/server';

/**
 * SIMULATED wallet: a deterministic in-test EIP-1193 provider, not the MetaMask extension.
 * It records every request so tests can assert exactly what the app asked MetaMask to do.
 */
const ADDRESS = `0x${'ab'.repeat(20)}`;
const OTHER = `0x${'cd'.repeat(20)}`;
const SIGNATURE = `0x${'12'.repeat(65)}`;

interface FakeOptions {
  chainId?: number;
  /** Methods that fail with this EIP-1193 error (only the first `times` calls). */
  fail?: Record<string, { code: number; times?: number }>;
  unknownChains?: number[];
}

function installMetaMask(options: FakeOptions = {}) {
  let chainId = options.chainId ?? 97;
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const calls: { method: string; params?: unknown }[] = [];
  const failures = new Map(
    Object.entries(options.fail ?? {}).map(([m, f]) => [m, { ...f, left: f.times ?? Infinity }]),
  );
  const emit = (event: string, ...args: unknown[]) =>
    listeners.get(event)?.forEach((listener) => listener(...args));
  const provider: Eip1193Provider = {
    isMetaMask: true,
    async request({ method, params }) {
      calls.push({ method, params });
      const failure = failures.get(method);
      if (failure && failure.left > 0) {
        failure.left--;
        throw Object.assign(new Error('provider error'), { code: failure.code });
      }
      const first = (params as Record<string, string>[] | undefined)?.[0];
      switch (method) {
        case 'eth_requestAccounts':
        case 'eth_accounts':
          return [ADDRESS];
        case 'eth_chainId':
          return `0x${chainId.toString(16)}`;
        case 'wallet_switchEthereumChain': {
          const target = parseInt(first!.chainId!, 16);
          if (options.unknownChains?.includes(target)) {
            throw Object.assign(new Error('unknown chain'), { code: 4902 });
          }
          chainId = target;
          emit('chainChanged', first!.chainId);
          return null;
        }
        case 'wallet_addEthereumChain':
          chainId = parseInt(first!.chainId!, 16);
          options.unknownChains = options.unknownChains?.filter((c) => c !== chainId);
          return null;
        case 'personal_sign':
          return SIGNATURE;
        case 'wallet_revokePermissions':
          return null;
        default:
          throw Object.assign(new Error('unsupported'), { code: 4200 });
      }
    },
    on: (event, listener) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
    },
    removeListener: (event, listener) => listeners.get(event)?.delete(listener),
  };
  window.ethereum = provider;
  return { provider, calls, emit };
}

afterEach(() => {
  delete window.ethereum;
});

const walletConfig = {
  chainIds: [97, 31337],
  defaultChainId: 97,
  challengeTtlSeconds: 300,
  recentAuthMinutes: 15,
};
const emptyList = { data: [], page: 1, pageSize: 20, total: 0 };

function mockWalletApi(onLogin?: (body: unknown) => Response | Promise<Response>) {
  const bodies: { challenge: unknown[]; login: unknown[] } = { challenge: [], login: [] };
  server.use(
    http.get(API('/api/auth/wallet/config'), () => HttpResponse.json(walletConfig)),
    http.post(API('/api/auth/wallet/challenge'), async ({ request }) => {
      bodies.challenge.push(await request.json());
      return HttpResponse.json(
        { message: 'localhost wants you to sign in with your Ethereum account:\n…', expiresAt: '' },
        { status: 201 },
      );
    }),
    http.post(API('/api/auth/wallet/login'), async ({ request }) => {
      const body = await request.json();
      bodies.login.push(body);
      if (onLogin) return onLogin(body);
      const me = meFixture();
      mockMe(me);
      return HttpResponse.json(me);
    }),
    http.get(API('/api/certificates'), () => HttpResponse.json(emptyList)),
    http.get(API('/api/templates'), () => HttpResponse.json({ data: [] })),
  );
  return bodies;
}

describe('wallet client (simulated EIP-1193 provider)', () => {
  it('maps provider errors to clear messages', () => {
    expect(toWalletError({ code: 4001 }).message).toBe('You cancelled the request in MetaMask.');
    expect(toWalletError({ code: -32002 }).code).toBe('PENDING');
    expect(toWalletError({ code: 4100 }).code).toBe('NO_ACCOUNT');
    expect(toWalletError({ code: 4900 }).code).toBe('DISCONNECTED');
    expect(toWalletError(new Error('boom')).code).toBe('PROVIDER');
  });

  it('finds MetaMask among several EIP-6963 wallets, and reports when it is missing', async () => {
    expect(await discoverMetaMask(50)).toBeNull();

    const other = { request: async () => null } as Eip1193Provider;
    const metamask = { request: async () => null } as Eip1193Provider;
    const announce = () => {
      for (const [rdns, provider] of [
        ['com.other.wallet', other],
        ['io.metamask', metamask],
      ] as const) {
        window.dispatchEvent(
          new CustomEvent('eip6963:announceProvider', {
            detail: { info: { uuid: rdns, name: rdns, icon: '', rdns }, provider },
          }),
        );
      }
    };
    window.addEventListener('eip6963:requestProvider', announce);
    try {
      expect(await discoverMetaMask(50)).toBe(metamask);
    } finally {
      window.removeEventListener('eip6963:requestProvider', announce);
    }
  });

  it('adds BNB Smart Chain Testnet when MetaMask does not know it yet', async () => {
    const { provider, calls } = installMetaMask({ chainId: 1, unknownChains: [97] });
    await switchChain(provider, 97);
    expect(calls.map((c) => c.method)).toEqual([
      'wallet_switchEthereumChain',
      'wallet_addEthereumChain',
    ]);
    expect(calls[1]!.params).toEqual([addChainParams(97)]);
    expect(addChainParams(97)).toMatchObject({
      chainId: '0x61',
      chainName: 'BNB Smart Chain Testnet',
      nativeCurrency: { symbol: 'tBNB', decimals: 18 },
      blockExplorerUrls: ['https://testnet.bscscan.com'],
    });
  });

  it('signs the readable message text (hex-encoded UTF-8), never a transaction', async () => {
    const { provider, calls } = installMetaMask();
    await signMessage(provider, ADDRESS, 'Hi ✓');
    expect(calls).toEqual([{ method: 'personal_sign', params: ['0x486920e29c93', ADDRESS] }]);
  });
});

describe('MetaMask sign-in', () => {
  it('connects, requests a challenge, signs it and signs in', async () => {
    mockMe(null);
    const { calls } = installMetaMask({ chainId: 97 });
    const bodies = mockWalletApi();
    const { user, router } = renderApp('/login?next=%2Fcertificates');

    await user.click(await screen.findByRole('button', { name: 'Sign in with MetaMask' }));
    expect(await screen.findByRole('heading', { name: 'Certificates' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/certificates');

    expect(bodies.challenge).toEqual([{ address: ADDRESS, chainId: 97, purpose: 'LOGIN' }]);
    expect(bodies.login).toEqual([
      {
        message: 'localhost wants you to sign in with your Ethereum account:\n…',
        signature: SIGNATURE,
      },
    ]);
    const methods = calls.map((c) => c.method);
    expect(methods).toEqual([
      'eth_requestAccounts',
      'eth_chainId',
      'eth_accounts',
      'eth_chainId',
      'wallet_getPermissions',
      'personal_sign',
    ]);
    expect(methods).not.toContain('eth_sendTransaction');
  });

  it('explains how to install MetaMask when it is missing', async () => {
    mockMe(null);
    mockWalletApi();
    renderApp('/login');
    const link = await screen.findByRole('link', { name: /Install MetaMask/ });
    expect(link).toHaveAttribute('href', 'https://metamask.io/download/');
    expect(screen.queryByRole('button', { name: 'Sign in with MetaMask' })).not.toBeInTheDocument();
  });

  it('handles a rejected connection and a rejected signature', async () => {
    mockMe(null);
    installMetaMask({
      fail: { eth_requestAccounts: { code: 4001, times: 1 }, personal_sign: { code: 4001 } },
    });
    const bodies = mockWalletApi();
    const { user } = renderApp('/login');
    const button = await screen.findByRole('button', { name: 'Sign in with MetaMask' });

    await user.click(button);
    expect(await screen.findByText('You cancelled the request in MetaMask.')).toBeInTheDocument();
    expect(bodies.challenge).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Sign in with MetaMask' }));
    await waitFor(() => expect(bodies.challenge).toHaveLength(1));
    expect(await screen.findByText('You cancelled the request in MetaMask.')).toBeInTheDocument();
    expect(bodies.login).toHaveLength(0);
  });

  it('switches an unsupported network to BSC Testnet, or explains when the switch is declined', async () => {
    mockMe(null);
    installMetaMask({ chainId: 1, fail: { wallet_switchEthereumChain: { code: 4001, times: 1 } } });
    const bodies = mockWalletApi((body) => {
      void body;
      return apiError(401, 'WALLET_NOT_LINKED', 'No CertiChain account uses this wallet.');
    });
    const { user } = renderApp('/login');

    await user.click(await screen.findByRole('button', { name: 'Sign in with MetaMask' }));
    expect(await screen.findByText('You cancelled the request in MetaMask.')).toBeInTheDocument();
    const alert = screen
      .getByText(/This network isn’t supported/)
      .closest('[role="alert"]') as HTMLElement;
    expect(within(alert).getByText(/This network isn’t supported/)).toBeInTheDocument();
    expect(screen.getByText('Ethereum')).toBeInTheDocument();

    await user.click(within(alert).getByRole('button', { name: 'BNB Smart Chain Testnet' }));
    expect(await screen.findByText('BNB Smart Chain Testnet')).toBeInTheDocument();
    expect(screen.queryByText(/This network isn’t supported/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sign in with MetaMask' }));
    // An unlinked wallet now gets sign-up / linking options instead of a bare error
    expect(await screen.findByText(/isn’t linked to a CertiChain account yet/)).toBeInTheDocument();
    expect(bodies.challenge).toEqual([{ address: ADDRESS, chainId: 97, purpose: 'LOGIN' }]);
  });

  it('follows account switches and disconnection in MetaMask, and can disconnect', async () => {
    mockMe(null);
    const { emit, calls } = installMetaMask();
    mockWalletApi(() =>
      apiError(401, 'WALLET_NOT_LINKED', 'No CertiChain account uses this wallet.'),
    );
    const { user } = renderApp('/login');

    await user.click(await screen.findByRole('button', { name: 'Sign in with MetaMask' }));
    expect(await screen.findByText('0xabab…abab')).toBeInTheDocument();

    emit('accountsChanged', [OTHER]);
    expect(await screen.findByText('0xcdcd…cdcd')).toBeInTheDocument();

    emit('accountsChanged', []);
    await waitFor(() => expect(screen.queryByText('0xcdcd…cdcd')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Sign in with MetaMask' }));
    await user.click(await screen.findByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(screen.queryByText('0xabab…abab')).not.toBeInTheDocument());
    expect(calls.map((c) => c.method)).toContain('wallet_revokePermissions');
  });
});

describe('wallet settings', () => {
  const list = (overrides = {}) => ({
    wallets: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        address: ADDRESS,
        createdAt: '2026-11-01T00:00:00.000Z',
        lastUsedAt: null,
        currentSession: true,
      },
    ],
    hasPassword: true,
    maxWallets: 3,
    recentAuthUntil: '2026-11-30T00:00:00.000Z',
    ...overrides,
  });

  it('lists linked wallets and unlinks after confirmation', async () => {
    mockMe(meFixture());
    let deleted: string | null = null;
    let current = list();
    server.use(
      http.get(API('/api/auth/wallet/config'), () => HttpResponse.json(walletConfig)),
      http.get(API('/api/wallets'), () => HttpResponse.json(current)),
      http.delete(API('/api/wallets/:id'), ({ params }) => {
        deleted = String(params.id);
        current = list({ wallets: [] });
        return HttpResponse.json(current);
      }),
    );
    const { user } = renderApp('/settings');
    expect(await screen.findByText('0xabab…abab')).toBeInTheDocument();
    expect(screen.getByText('This session')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Unlink' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Unlink wallet' }));
    await waitFor(() => expect(deleted).toBe('11111111-1111-4111-8111-111111111111'));
    expect(await screen.findByText(/No wallets linked yet/)).toBeInTheDocument();
  });

  it('asks for a fresh sign-in when linking needs recent authentication', async () => {
    mockMe(meFixture());
    installMetaMask();
    server.use(
      http.get(API('/api/auth/wallet/config'), () => HttpResponse.json(walletConfig)),
      http.get(API('/api/wallets'), () => HttpResponse.json(list({ wallets: [] }))),
      http.post(API('/api/auth/wallet/challenge'), () =>
        HttpResponse.json({ message: 'msg', expiresAt: '' }, { status: 201 }),
      ),
      http.post(API('/api/wallets'), () =>
        apiError(403, 'RECENT_AUTH_REQUIRED', 'For your security, sign in again.'),
      ),
    );
    const { user } = renderApp('/settings');
    await user.click(await screen.findByRole('button', { name: 'Link a MetaMask wallet' }));
    expect(
      await screen.findByText('For your security, sign in again before changing how you sign in.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in again' })).toBeInTheDocument();
  });

  it('offers "Set password" instead of "Change password" to wallet-only accounts', async () => {
    mockMe({ ...meFixture(), authMethods: { password: false, wallets: 1 } });
    server.use(
      http.get(API('/api/auth/wallet/config'), () => HttpResponse.json(walletConfig)),
      http.get(API('/api/wallets'), () => HttpResponse.json(list({ hasPassword: false }))),
    );
    renderApp('/settings');
    expect(await screen.findByRole('button', { name: 'Set password' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument();
  });
});
