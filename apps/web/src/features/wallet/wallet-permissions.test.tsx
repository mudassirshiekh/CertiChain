import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it } from 'vitest';
import type { AdminWalletPermissions, InstitutionWalletState } from '@/lib/types';
import type { Eip1193Provider } from '@/lib/wallet';
import { renderApp } from '@/test/render';
import { API, apiError, meFixture, mockMe, server } from '@/test/server';

/**
 * SIMULATED: API responses are mocked and MetaMask is an in-test EIP-1193 provider. The real
 * verification of receipts and events is covered by the API integration tests against a local chain.
 */
const MANAGER = `0x${'aa'.repeat(20)}`;
const ADDR_A = `0x${'11'.repeat(20)}`;
const ADDR_B = `0x${'22'.repeat(20)}`;
const TX_HASH = `0x${'9'.repeat(64)}`;

afterEach(() => {
  delete window.ethereum;
});

const user = (role: 'ISSUER' | 'INSTITUTION_ADMIN' = 'ISSUER') => ({
  id: 'u1',
  name: 'Ian Issuer',
  email: 'ian@alpha.edu',
  role,
});

function institutionState(overrides: Partial<InstitutionWalletState> = {}): InstitutionWalletState {
  return {
    signingMode: 'CUSTODIAL',
    walletSigningAvailable: true,
    institutionStatus: 'APPROVED',
    onchainSuspended: false,
    activeIssuerWallets: 0,
    awaitingSignatures: 0,
    permissions: [],
    eligibleWallets: [{ id: 'w1', address: ADDR_A, permissions: ['ISSUE'], user: user() }],
    ...overrides,
  };
}

function mockInstitutionApi(initial: InstitutionWalletState) {
  const calls: { method: string; url: string; body?: unknown }[] = [];
  let state = initial;
  server.use(
    http.get(API('/api/wallets'), () =>
      HttpResponse.json({ wallets: [], hasPassword: true, maxWallets: 3, recentAuthUntil: '' }),
    ),
    http.get(API('/api/institution/wallet-permissions'), () => HttpResponse.json(state)),
    http.post(API('/api/institution/wallet-permissions'), async ({ request }) => {
      const body = await request.json();
      calls.push({ method: 'POST', url: 'request', body });
      state = institutionState({
        eligibleWallets: [],
        permissions: [
          {
            id: 'p1',
            institutionId: 'i1',
            address: ADDR_A,
            permissions: ['ISSUE'],
            status: 'PENDING_GRANT',
            txHash: null,
            confirmedAt: null,
            createdAt: '2026-12-01T00:00:00.000Z',
            user: user(),
          },
        ],
      });
      return HttpResponse.json(state.permissions[0], { status: 201 });
    }),
    http.put(API('/api/institution/signing-mode'), async ({ request }) => {
      const { mode } = (await request.json()) as { mode: 'CUSTODIAL' | 'WALLET' };
      calls.push({ method: 'PUT', url: 'mode', body: { mode } });
      state = { ...state, signingMode: mode };
      return HttpResponse.json(state);
    }),
  );
  return calls;
}

describe('institution wallet permissions and signing mode (Settings, simulated)', () => {
  it('lets an institution admin request authorisation for a linked wallet', async () => {
    mockMe(meFixture({ role: 'INSTITUTION_ADMIN' }));
    const calls = mockInstitutionApi(institutionState());
    const { user: u } = renderApp('/settings');

    expect(await screen.findByRole('heading', { name: 'Institution wallets' })).toBeInTheDocument();
    await u.click(await screen.findByRole('button', { name: 'Request' }));
    expect(calls).toEqual([{ method: 'POST', url: 'request', body: { walletId: 'w1' } }]);
    expect(await screen.findByText('Awaiting platform approval')).toBeInTheDocument();
  });

  it('shows who the permission is for and offers removal of active wallets', async () => {
    mockMe(meFixture({ role: 'INSTITUTION_ADMIN' }));
    mockInstitutionApi(
      institutionState({
        activeIssuerWallets: 1,
        eligibleWallets: [],
        permissions: [
          {
            id: 'p1',
            institutionId: 'i1',
            address: ADDR_A,
            permissions: ['ISSUE'],
            status: 'ACTIVE',
            txHash: TX_HASH,
            confirmedAt: '2026-12-01T00:00:00.000Z',
            createdAt: '2026-12-01T00:00:00.000Z',
            user: user(),
          },
        ],
      }),
    );
    renderApp('/settings');
    expect(await screen.findByText('Authorised on-chain')).toBeInTheDocument();
    expect(screen.getByText(/Ian Issuer · Issue/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove access' })).toBeEnabled();
  });

  it('only switches to wallet signing when an authorised issuing wallet exists', async () => {
    mockMe(meFixture({ role: 'INSTITUTION_ADMIN' }));
    mockInstitutionApi(institutionState({ activeIssuerWallets: 0 }));
    renderApp('/settings');
    const toggle = await screen.findByRole('switch', { name: 'Use institution wallets to sign' });
    expect(toggle).toBeDisabled();
    expect(
      screen.getByText(/needs at least one wallet the platform has authorised/),
    ).toBeInTheDocument();
  });

  it('switches signing mode with an authorised wallet, and explains when the server has it off', async () => {
    mockMe(meFixture({ role: 'INSTITUTION_ADMIN' }));
    const calls = mockInstitutionApi(institutionState({ activeIssuerWallets: 1 }));
    const { user: u } = renderApp('/settings');
    const toggle = await screen.findByRole('switch', { name: 'Use institution wallets to sign' });
    expect(toggle).toBeEnabled();
    await u.click(toggle);
    expect(await screen.findByText('Your institution wallets sign')).toBeInTheDocument();
    expect(calls).toContainEqual({ method: 'PUT', url: 'mode', body: { mode: 'WALLET' } });
  });

  it('says wallet signing is unavailable when the server has not enabled it', async () => {
    mockMe(meFixture({ role: 'INSTITUTION_ADMIN' }));
    mockInstitutionApi(institutionState({ activeIssuerWallets: 1, walletSigningAvailable: false }));
    renderApp('/settings');
    expect(await screen.findByText(/not available on this server yet/)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Use institution wallets to sign' })).toBeDisabled();
  });

  it('hides wallet management from issuers', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    server.use(
      http.get(API('/api/wallets'), () =>
        HttpResponse.json({ wallets: [], hasPassword: true, maxWallets: 3, recentAuthUntil: '' }),
      ),
    );
    renderApp('/settings');
    await screen.findByRole('heading', { name: 'MetaMask wallets' });
    expect(screen.queryByRole('heading', { name: 'Institution wallets' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Signing mode' })).not.toBeInTheDocument();
  });
});

function makeManager() {
  const calls: { method: string; params?: unknown }[] = [];
  const provider = {
    isMetaMask: true,
    async request({ method, params }: { method: string; params?: unknown }) {
      calls.push({ method, params });
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [MANAGER];
      if (method === 'eth_chainId') return '0x7a69';
      if (method === 'eth_sendTransaction') return TX_HASH;
      return null;
    },
    on() {},
    removeListener() {},
  } as unknown as Eip1193Provider;
  return { provider, calls };
}

const adminList = (overrides: Partial<AdminWalletPermissions> = {}): AdminWalletPermissions => ({
  chain: { chainId: 31337, registryAddress: `0x${'5f'.repeat(20)}` },
  suspensionTasks: [],
  items: [
    {
      id: 'row1',
      institutionId: 'i1',
      address: ADDR_A,
      permissions: ['ISSUE'],
      status: 'ACTIVE',
      txHash: null,
      confirmedAt: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      user: user(),
      institution: { id: 'i1', name: 'Alpha University', status: 'APPROVED' },
      rotationCandidates: [{ id: 'w2', address: ADDR_B, userName: 'Ivy Issuer' }],
    },
  ],
  ...overrides,
});

describe('platform admin wallet approvals (simulated MetaMask)', () => {
  it('rotates a wallet: prepares with the right row and replacement, signs, then confirms', async () => {
    mockMe(meFixture({ role: 'PLATFORM_ADMIN' }, null));
    const manager = makeManager();
    window.ethereum = manager.provider;
    const seen: { prepare?: unknown; confirm?: unknown; prepareUrl?: string } = {};
    server.use(
      http.get(API('/api/admin/wallet-permissions'), () => HttpResponse.json(adminList())),
      http.post(API('/api/admin/wallet-permissions/:id/rotate/prepare'), async ({ request }) => {
        seen.prepareUrl = new URL(request.url).pathname;
        seen.prepare = await request.json();
        return HttpResponse.json({
          chainId: 31337,
          to: `0x${'5f'.repeat(20)}`,
          data: '0xdeadbeef',
          summary: 'Move the permissions of Alpha University',
        });
      }),
      http.post(API('/api/admin/wallet-permissions/:id/rotate/confirm'), async ({ request }) => {
        seen.confirm = await request.json();
        return HttpResponse.json({});
      }),
    );
    const { user: u } = renderApp('/admin/wallets');

    await u.click(await screen.findByRole('button', { name: 'Rotate' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByRole('combobox', { name: /Replacement wallet/ })).toHaveValue('w2');
    await u.click(within(dialog).getByRole('button', { name: 'Prepare' }));

    // The previously-broken step: the API is asked to prepare THIS row with the CHOSEN wallet
    await waitFor(() => expect(seen.prepare).toEqual({ newWalletId: 'w2' }));
    expect(seen.prepareUrl).toBe('/api/admin/wallet-permissions/row1/rotate/prepare');

    expect(await screen.findByText('Move the permissions of Alpha University')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Sign in MetaMask' }));
    await waitFor(() => expect(seen.confirm).toEqual({ newWalletId: 'w2', txHash: TX_HASH }));

    const send = manager.calls.find((c) => c.method === 'eth_sendTransaction');
    expect(send?.params).toEqual([
      { from: MANAGER, to: `0x${'5f'.repeat(20)}`, data: '0xdeadbeef', value: '0x0' },
    ]);
  });

  it('shows the API error instead of signing when a request cannot be prepared', async () => {
    mockMe(meFixture({ role: 'PLATFORM_ADMIN' }, null));
    const manager = makeManager();
    window.ethereum = manager.provider;
    server.use(
      http.get(API('/api/admin/wallet-permissions'), () =>
        HttpResponse.json(
          adminList({
            items: [{ ...adminList().items[0]!, status: 'PENDING_GRANT', rotationCandidates: [] }],
          }),
        ),
      ),
      http.post(API('/api/admin/wallet-permissions/row1/prepare'), () =>
        apiError(409, 'WALLET_BOUND_ELSEWHERE', 'This wallet is already authorised elsewhere.'),
      ),
    );
    const { user: u } = renderApp('/admin/wallets');
    await u.click(await screen.findByRole('button', { name: 'Authorise on-chain' }));
    expect(
      await screen.findByText('This wallet is already authorised elsewhere.'),
    ).toBeInTheDocument();
    expect(manager.calls.map((c) => c.method)).not.toContain('eth_sendTransaction');
  });

  it('lists suspension tasks and is closed to everyone but platform admins', async () => {
    mockMe(meFixture({ role: 'PLATFORM_ADMIN' }, null));
    server.use(
      http.get(API('/api/admin/wallet-permissions'), () =>
        HttpResponse.json(
          adminList({
            suspensionTasks: [
              {
                institutionId: 'i1',
                institutionName: 'Alpha University',
                institutionStatus: 'SUSPENDED',
                action: 'SUSPEND',
              },
            ],
          }),
        ),
      ),
    );
    renderApp('/admin/wallets');
    expect(await screen.findByRole('button', { name: 'Suspend on-chain' })).toBeInTheDocument();
  });

  it('blocks institution users from the platform page', async () => {
    mockMe(meFixture({ role: 'INSTITUTION_ADMIN' }));
    renderApp('/admin/wallets');
    expect(await screen.findByText(/don’t have access to this page/)).toBeInTheDocument();
  });
});
