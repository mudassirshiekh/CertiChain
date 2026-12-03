import { act, renderHook, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it } from 'vitest';
import type { Eip1193Provider } from '@/lib/wallet';
import { renderApp } from '@/test/render';
import { API, apiError, mockMe, server } from '@/test/server';
import { timing } from './timing';
import { useMetaMask } from './useMetaMask';

/** SIMULATED wallet: permission, account and connection changes. No real extension is involved. */
const FIRST = `0x${'ab'.repeat(20)}`;
const SECOND = `0x${'cd'.repeat(20)}`;
const SIGNATURE = `0x${'12'.repeat(65)}`;
const SIGN_IN = 'Sign in with MetaMask';

function installWallet() {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const calls: string[] = [];
  const wallet = {
    /** What `eth_accounts` reports: the accounts this site may currently use */
    permitted: [] as string[],
    /** What the user picks when asked for access */
    choose: FIRST,
    signError: null as number | null,
    holdSignature: false,
    release: () => undefined as void,
    /** Networks this site may use (`wallet_getPermissions`); null: the wallet does not report them */
    chains: null as string[] | null,
    /** Networks the user grants when asked; an error code to refuse instead */
    grant: null as string[] | null,
    grantError: null as number | null,
    holdGrant: false,
    releaseGrant: () => undefined as void,
    requested: [] as unknown[],
    calls,
    count: (method: string) => calls.filter((m) => m === method).length,
    emit: (event: string, ...args: unknown[]) =>
      act(() => listeners.get(event)?.forEach((listener) => listener(...args))),
  };
  const provider = {
    isMetaMask: true,
    async request({ method, params }: { method: string; params?: unknown[] }) {
      calls.push(method);
      // Like MetaMask: the signer must be permitted on the site's current network (CAIP-25)
      const networkRefused = () =>
        wallet.chains !== null && !wallet.chains.includes('0x61')
          ? Object.assign(new Error(`The requested account ${FIRST} has not been authorized`), {
              code: 4100,
            })
          : null;
      if (method === 'eth_accounts') return wallet.permitted;
      if (method === 'eth_requestAccounts') {
        wallet.permitted = [wallet.choose];
        return wallet.permitted;
      }
      if (method === 'eth_chainId') return '0x61';
      if (method === 'wallet_getPermissions') {
        if (wallet.chains === null) return null;
        return [
          { parentCapability: 'eth_accounts', caveats: [] },
          {
            parentCapability: 'endowment:permitted-chains',
            caveats: [{ type: 'restrictNetworkSwitching', value: wallet.chains }],
          },
        ];
      }
      if (method === 'wallet_requestPermissions') {
        wallet.requested.push(params?.[0]);
        if (wallet.holdGrant) await new Promise<void>((resolve) => (wallet.releaseGrant = resolve));
        if (wallet.grantError) {
          throw Object.assign(new Error('User rejected the request.'), { code: wallet.grantError });
        }
        if (wallet.grant) wallet.chains = wallet.grant;
        return [];
      }
      if (method === 'eth_sendTransaction') {
        const refused = networkRefused();
        if (refused) throw refused;
        return `0x${'ef'.repeat(32)}`;
      }
      if (method === 'personal_sign') {
        const refused = networkRefused();
        if (refused) throw refused;
        if (wallet.signError) {
          throw Object.assign(new Error('provider error'), { code: wallet.signError });
        }
        if (wallet.holdSignature) {
          await new Promise<void>((resolve) => (wallet.release = resolve));
        }
        return SIGNATURE;
      }
      return null;
    },
    on: (event: string, listener: (...args: unknown[]) => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
    },
    removeListener: (event: string, listener: (...args: unknown[]) => void) =>
      listeners.get(event)?.delete(listener),
  } as unknown as Eip1193Provider;
  window.ethereum = provider;
  return wallet;
}

/** The wallet is not linked to an account, so the sign-in page (and its wallet state) stays. */
function mockApi(onChallenge?: () => void) {
  const challenges: { address: string }[] = [];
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
      challenges.push((await request.json()) as { address: string });
      onChallenge?.();
      return HttpResponse.json({ message: 'sign me', expiresAt: '' }, { status: 201 });
    }),
    http.post(API('/api/auth/wallet/login'), async ({ request }) => {
      logins.push(await request.json());
      return apiError(401, 'WALLET_NOT_LINKED', 'No CertiChain account uses this wallet.');
    }),
  );
  return { challenges, logins };
}

async function signInOnce(onChallenge?: () => void) {
  mockMe(null);
  const wallet = installWallet();
  const api = mockApi(onChallenge);
  const view = renderApp('/login');
  const click = async () => view.user.click(await screen.findByRole('button', { name: SIGN_IN }));
  await click();
  return { wallet, api, click, ...view };
}

const connectedBadge = () => screen.queryByRole('button', { name: 'Disconnect' });

afterEach(() => {
  timing.slowAfterMs = 12_000;
  delete window.ethereum;
});

describe('wallet connection state (simulated)', () => {
  it('asks for access again when the permission was removed without any event', async () => {
    const { wallet, api, click } = await signInOnce();
    await waitFor(() => expect(api.logins).toHaveLength(1));
    wallet.permitted = [];

    await click();
    await waitFor(() => expect(api.logins).toHaveLength(2));
    expect(wallet.count('eth_requestAccounts')).toBe(2);
  });

  it('clears the connection on error 4100, never retries by itself, and reconnects on click', async () => {
    mockMe(null);
    const wallet = installWallet();
    wallet.signError = 4100;
    const api = mockApi();
    const { user } = renderApp('/login');

    await user.click(await screen.findByRole('button', { name: SIGN_IN }));
    expect(await screen.findByText(/has not given this site access/)).toBeInTheDocument();
    expect(connectedBadge()).not.toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(wallet.count('personal_sign')).toBe(1);
    expect(api.challenges).toHaveLength(1);

    wallet.signError = null;
    await user.click(screen.getByRole('button', { name: SIGN_IN }));
    await waitFor(() => expect(api.logins).toHaveLength(1));
    expect(wallet.count('eth_requestAccounts')).toBe(2);
  });

  it('does not prompt for a signature when access disappears before signing', async () => {
    let revoke: () => void = () => undefined;
    const { wallet, api } = await signInOnce(() => revoke());
    await waitFor(() => expect(api.logins).toHaveLength(1));
    const before = wallet.count('personal_sign');
    revoke = () => (wallet.permitted = []);

    await act(async () => screen.getByRole('button', { name: SIGN_IN }).click());
    expect(await screen.findByText(/has not given this site access/)).toBeInTheDocument();
    expect(wallet.count('personal_sign')).toBe(before);
    expect(connectedBadge()).not.toBeInTheDocument();
  });

  it('uses the current account when it was switched without an event', async () => {
    const { wallet, api, click } = await signInOnce();
    await waitFor(() => expect(api.logins).toHaveLength(1));
    wallet.permitted = [SECOND];

    await click();
    await waitFor(() => expect(api.logins).toHaveLength(2));
    expect(api.challenges[1]!.address).toBe(SECOND);
    expect(wallet.count('eth_requestAccounts')).toBe(1);
  });

  it('stops when the account changes while signing in, and works on the next click', async () => {
    mockMe(null);
    const wallet = installWallet();
    const api = mockApi(() => (wallet.permitted = [SECOND]));
    const { user } = renderApp('/login');

    await user.click(await screen.findByRole('button', { name: SIGN_IN }));
    expect(await screen.findByText(/account changed/)).toBeInTheDocument();
    expect(wallet.count('personal_sign')).toBe(0);

    await user.click(screen.getByRole('button', { name: SIGN_IN }));
    await waitFor(() => expect(api.logins).toHaveLength(1));
    expect(api.challenges[1]!.address).toBe(SECOND);
  });

  it('follows account, network and disconnect events, then reconnects', async () => {
    const { wallet, api, click } = await signInOnce();
    await waitFor(() => expect(api.logins).toHaveLength(1));

    await wallet.emit('accountsChanged', [SECOND]);
    expect(screen.getByText('0xcdcd…cdcd')).toBeInTheDocument();
    await wallet.emit('chainChanged', '0x1');
    expect(screen.getByText(/This network isn’t supported/)).toBeInTheDocument();
    await wallet.emit('disconnect', { code: 4900 });
    expect(connectedBadge()).not.toBeInTheDocument();

    await click();
    await waitFor(() => expect(api.logins).toHaveLength(2));
    expect(wallet.count('eth_requestAccounts')).toBe(2);
  });

  it('keeps the connection after a rejected signature and asks only once per click', async () => {
    mockMe(null);
    const wallet = installWallet();
    wallet.signError = 4001;
    const api = mockApi();
    const { user } = renderApp('/login');

    await user.click(await screen.findByRole('button', { name: SIGN_IN }));
    expect(await screen.findByText('You cancelled the request in MetaMask.')).toBeInTheDocument();
    expect(connectedBadge()).toBeInTheDocument();
    expect(wallet.count('personal_sign')).toBe(1);

    wallet.signError = null;
    await user.click(screen.getByRole('button', { name: SIGN_IN }));
    await waitFor(() => expect(api.logins).toHaveLength(1));
    expect(wallet.count('personal_sign')).toBe(2);
    expect(wallet.count('eth_requestAccounts')).toBe(1);
  });

  it('sends one signature request for a double click', async () => {
    mockMe(null);
    const wallet = installWallet();
    const api = mockApi();
    renderApp('/login');
    const button = await screen.findByRole('button', { name: SIGN_IN });

    await act(async () => {
      button.click();
      button.click();
    });
    await waitFor(() => expect(api.logins).toHaveLength(1));
    expect(api.challenges).toHaveLength(1);
    expect(wallet.count('personal_sign')).toBe(1);
  });

  it('does not stack a second prompt on one that was cancelled but not answered', async () => {
    mockMe(null);
    timing.slowAfterMs = 30;
    const wallet = installWallet();
    wallet.holdSignature = true;
    const api = mockApi();
    const { user } = renderApp('/login');

    await user.click(await screen.findByRole('button', { name: SIGN_IN }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: SIGN_IN }));
    expect(await screen.findByText(/already waiting/)).toBeInTheDocument();
    expect(wallet.count('personal_sign')).toBe(1);
    await act(async () => wallet.release());
    expect(api.logins).toEqual([]);
  });

  it('asks MetaMask once to allow BSC Testnet when the site lacks it, then signs', async () => {
    mockMe(null);
    const wallet = installWallet();
    wallet.chains = ['0x1'];
    wallet.grant = ['0x1', '0x61'];
    const api = mockApi();
    const { user } = renderApp('/login');

    await user.click(await screen.findByRole('button', { name: SIGN_IN }));
    await waitFor(() => expect(api.logins).toHaveLength(1));
    expect(wallet.requested).toEqual([
      {
        eth_accounts: {},
        'endowment:permitted-chains': {
          caveats: [{ type: 'restrictNetworkSwitching', value: ['0x1', '0x61'] }],
        },
      },
    ]);
    expect(wallet.count('personal_sign')).toBe(1);

    // Already permitted: no second permission prompt
    await user.click(screen.getByRole('button', { name: SIGN_IN }));
    await waitFor(() => expect(api.logins).toHaveLength(2));
    expect(wallet.count('wallet_requestPermissions')).toBe(1);
  });

  it('does not sign when the network permission is refused, and does not retry by itself', async () => {
    mockMe(null);
    const wallet = installWallet();
    wallet.chains = ['0x1'];
    wallet.grantError = 4001;
    const api = mockApi();
    const { user } = renderApp('/login');

    await user.click(await screen.findByRole('button', { name: SIGN_IN }));
    expect(await screen.findByText('You cancelled the request in MetaMask.')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(wallet.count('wallet_requestPermissions')).toBe(1);
    expect(wallet.count('personal_sign')).toBe(0);
    expect(api.logins).toEqual([]);
    expect(screen.getByText(/wallet_requestPermissions: code 4001/)).toBeInTheDocument();
  });

  it('explains what to do when MetaMask still has not allowed the network', async () => {
    mockMe(null);
    const wallet = installWallet();
    wallet.chains = ['0x1'];
    const { user } = renderApp('/login');
    mockApi();

    await user.click(await screen.findByRole('button', { name: SIGN_IN }));
    expect(
      await screen.findByText(/has not allowed this site to use your account on BNB Smart Chain/),
    ).toBeInTheDocument();
    expect(screen.getByText(/permitted networks: 0x1; site network: 0x61/)).toBeInTheDocument();
    expect(wallet.count('personal_sign')).toBe(0);
  });

  it('shows a sanitised technical detail for error 4100, without the address', async () => {
    mockMe(null);
    const wallet = installWallet();
    wallet.signError = 4100;
    mockApi();
    const { user } = renderApp('/login');

    await user.click(await screen.findByRole('button', { name: SIGN_IN }));
    expect(await screen.findByText(/on this network/)).toBeInTheDocument();
    expect(screen.getByText('personal_sign: code 4100, "provider error"')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(FIRST);
  });

  it('opens one network-permission prompt for overlapping transactions', async () => {
    const wallet = installWallet();
    wallet.chains = ['0x1'];
    wallet.grant = ['0x1', '0x61'];
    wallet.holdGrant = true;
    const { result } = renderHook(() => useMetaMask());
    await waitFor(() => expect(result.current.status).toBe('disconnected'));
    await act(() => result.current.connect());

    let first!: Promise<string>;
    await act(async () => {
      first = result.current.sendTx(FIRST, { to: SECOND, data: '0x' });
      await waitFor(() => expect(wallet.count('wallet_requestPermissions')).toBe(1));
      await expect(result.current.sendTx(FIRST, { to: SECOND, data: '0x' })).rejects.toMatchObject({
        code: 'PENDING',
      });
      wallet.releaseGrant();
      await expect(first).resolves.toMatch(/^0x/);
    });
    expect(wallet.count('wallet_requestPermissions')).toBe(1);
    expect(wallet.count('eth_sendTransaction')).toBe(1);
  });

  it('never sends a transaction from an account without permission', async () => {
    const wallet = installWallet();
    const { result } = renderHook(() => useMetaMask());
    await waitFor(() => expect(result.current.status).toBe('disconnected'));
    await act(() => result.current.connect());
    wallet.permitted = [];

    await act(async () => {
      await expect(result.current.sendTx(FIRST, { to: SECOND, data: '0x' })).rejects.toMatchObject({
        code: 'NO_ACCOUNT',
      });
    });
    expect(wallet.count('eth_sendTransaction')).toBe(0);
    expect(result.current.status).toBe('disconnected');
    expect(result.current.address).toBeNull();
  });
});
