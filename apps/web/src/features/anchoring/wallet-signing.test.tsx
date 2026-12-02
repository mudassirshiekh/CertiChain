import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it } from 'vitest';
import type { CertificateDetail, SigningJob } from '@/lib/types';
import type { Eip1193Provider } from '@/lib/wallet';
import { renderApp } from '@/test/render';
import { API, apiError, certificateFixture, meFixture, mockMe, server } from '@/test/server';

/**
 * SIMULATED: MetaMask is an in-test EIP-1193 provider and the API is mocked. Real signature,
 * calldata, receipt and event checks are covered by the API integration tests on a local chain.
 */
const WALLET = `0x${'ab'.repeat(20)}`;
const REGISTRY = `0x${'5f'.repeat(20)}`;
const TX = `0x${'7'.repeat(64)}`;

afterEach(() => {
  delete window.ethereum;
});

function provider(options: { reject?: boolean; chain?: number } = {}) {
  const calls: { method: string; params?: unknown }[] = [];
  let chain = options.chain ?? 31337;
  const p = {
    isMetaMask: true,
    async request({ method, params }: { method: string; params?: unknown }) {
      calls.push({ method, params });
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [WALLET];
      if (method === 'eth_chainId') return `0x${chain.toString(16)}`;
      if (method === 'wallet_switchEthereumChain') {
        chain = parseInt((params as { chainId: string }[])[0]!.chainId, 16);
        return null;
      }
      if (method === 'eth_sendTransaction') {
        if (options.reject) throw Object.assign(new Error('rejected'), { code: 4001 });
        return TX;
      }
      return null;
    },
    on() {},
    removeListener() {},
  } as unknown as Eip1193Provider;
  return { p, calls };
}

const anchoring = (overrides: Partial<NonNullable<CertificateDetail['anchoring']>> = {}) => ({
  id: 'job1',
  signingMode: 'WALLET' as const,
  signerAddress: null,
  txHash: null,
  explorerUrl: null,
  type: 'ISSUE' as const,
  status: 'AWAITING_SIGNATURE' as const,
  attempts: 0,
  maxAttempts: 5,
  lastError: null,
  runAfter: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

const pendingCert = (a = anchoring()): CertificateDetail => ({
  ...certificateFixture({
    status: 'PENDING',
    blockchain: {
      ...certificateFixture().blockchain,
      txHash: null,
      blockNumber: null,
      anchoredAt: null,
      chainId: null,
    },
  }),
  anchoring: a,
});

function mockApi(initial: CertificateDetail) {
  let current = initial;
  const seen: { prepare: unknown[]; submit: unknown[] } = { prepare: [], submit: [] };
  server.use(
    http.get(API('/api/certificates/:id'), () => HttpResponse.json(current)),
    http.get(API('/api/anchoring/jobs'), () => HttpResponse.json({ data: [] })),
    http.post(API('/api/anchoring/jobs/:id/verify'), () =>
      HttpResponse.json({ id: 'job1', status: current.anchoring?.status }),
    ),
  );
  return {
    seen,
    set: (c: CertificateDetail) => (current = c),
    prepareOk: () =>
      server.use(
        http.post(API('/api/anchoring/jobs/:id/transaction'), async ({ request }) => {
          seen.prepare.push(await request.json());
          return HttpResponse.json({
            chainId: 31337,
            to: REGISTRY,
            data: '0xfeedbeef',
            summary: 'Anchor certificate',
            wallet: WALLET,
            deadline: '2026-12-01T01:00:00.000Z',
          });
        }),
      ),
    submit: (respond: (hash: string) => Response | Promise<Response>) =>
      server.use(
        http.post(API('/api/anchoring/jobs/:id/submitted'), async ({ request }) => {
          const body = (await request.json()) as { txHash: string };
          seen.submit.push(body);
          return respond(body.txHash);
        }),
      ),
  };
}

const open = () => renderApp('/certificates/c1');

describe('wallet-signed issuance (simulated MetaMask)', () => {
  it('explains wallet signing, signs in MetaMask, reports the hash and shows the confirmed transaction', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    const api = mockApi(pendingCert());
    api.prepareOk();
    const mm = provider();
    window.ethereum = mm.p;
    api.submit((hash) => {
      api.set({
        ...certificateFixture({ status: 'ISSUED' }),
        anchoring: anchoring({ status: 'CONFIRMED', txHash: hash, signerAddress: WALLET }),
      });
      return HttpResponse.json({ id: 'job1', status: 'CONFIRMED', txHash: hash });
    });
    const { user } = open();

    expect(await screen.findByText(/server will not sign for you/)).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Sign in MetaMask' }));

    await waitFor(() => expect(api.seen.submit).toEqual([{ txHash: TX }]));
    expect(api.seen.prepare).toEqual([{ wallet: WALLET }]);
    const send = mm.calls.find((c) => c.method === 'eth_sendTransaction');
    expect(send?.params).toEqual([
      { from: WALLET, to: REGISTRY, data: '0xfeedbeef', value: '0x0' },
    ]);

    // Final state shows the real wallet, transaction and block
    expect(await screen.findByText('Signed by your wallet')).toBeInTheDocument();
    expect(screen.getByText(WALLET)).toBeInTheDocument();
    expect(screen.getByText(TX)).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
  });

  it('switches the wallet to the registry network before sending', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    const api = mockApi(pendingCert());
    api.prepareOk();
    api.submit(() => HttpResponse.json({ id: 'job1', status: 'SUBMITTED', txHash: TX }));
    const mm = provider({ chain: 1 });
    window.ethereum = mm.p;
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: 'Sign in MetaMask' }));
    await waitFor(() => expect(api.seen.submit).toHaveLength(1));
    const methods = mm.calls.map((c) => c.method);
    expect(methods.indexOf('wallet_switchEthereumChain')).toBeLessThan(
      methods.indexOf('eth_sendTransaction'),
    );
  });

  it('keeps the request open when the user rejects in MetaMask, and offers to sign again', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    const api = mockApi(pendingCert());
    api.prepareOk();
    api.submit(() => HttpResponse.json({}));
    window.ethereum = provider({ reject: true }).p;
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: 'Sign in MetaMask' }));
    expect(await screen.findByText('You cancelled the request in MetaMask.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign again in MetaMask' })).toBeEnabled();
    expect(api.seen.submit).toEqual([]); // nothing was reported, nothing changed
  });

  it('shows why a transaction was not accepted (reverted or expired) and lets the user sign again', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    const api = mockApi(pendingCert());
    api.prepareOk();
    window.ethereum = provider().p;
    api.submit(() =>
      HttpResponse.json({
        id: 'job1',
        status: 'AWAITING_SIGNATURE',
        lastError: 'The transaction was reverted on-chain. Nothing was recorded. Sign again.',
      }),
    );
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: 'Sign in MetaMask' }));
    expect(await screen.findByText(/reverted on-chain/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign again in MetaMask' })).toBeEnabled();
  });

  it('never sends a transaction when the server refuses to prepare it', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    mockApi(pendingCert());
    server.use(
      http.post(API('/api/anchoring/jobs/:id/transaction'), () =>
        apiError(
          403,
          'WALLET_NOT_AUTHORIZED',
          'This wallet has not been authorised for this action by the platform yet',
        ),
      ),
    );
    const mm = provider();
    window.ethereum = mm.p;
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: 'Sign in MetaMask' }));
    expect(await screen.findByText(/has not been authorised for this action/)).toBeInTheDocument();
    expect(mm.calls.map((c) => c.method)).not.toContain('eth_sendTransaction');
  });

  it('after a lost connection, resends only the report (never the transaction)', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    const api = mockApi(pendingCert());
    api.prepareOk();
    const mm = provider();
    window.ethereum = mm.p;
    let attempts = 0;
    api.submit((hash) => {
      attempts++;
      if (attempts === 1) return HttpResponse.error();
      return HttpResponse.json({ id: 'job1', status: 'SUBMITTED', txHash: hash });
    });
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: 'Sign in MetaMask' }));
    await user.click(await screen.findByRole('button', { name: 'Check my sent transaction' }));
    await waitFor(() => expect(api.seen.submit).toHaveLength(2));
    expect(api.seen.submit[1]).toEqual({ txHash: TX });
    expect(mm.calls.filter((c) => c.method === 'eth_sendTransaction')).toHaveLength(1);
  });

  it('shows the in-flight transaction after a reload and keeps checking it', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    mockApi(
      pendingCert(
        anchoring({ status: 'SUBMITTED', txHash: TX, explorerUrl: 'https://explorer.test/tx/1' }),
      ),
    );
    window.ethereum = provider().p;
    open();
    expect(
      await screen.findByText(/Waiting for the blockchain to confirm transaction/),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Explorer/ })).toHaveAttribute(
      'href',
      'https://explorer.test/tx/1',
    );
    expect(screen.queryByRole('button', { name: /Sign in MetaMask/ })).not.toBeInTheDocument();
  });

  it('asks an admin to sign revocations: issuers see no signing button', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    mockApi({
      ...certificateFixture({ status: 'REVOKED' }),
      anchoring: anchoring({ type: 'REVOKE' }),
    });
    open();
    expect(await screen.findByText('Revocation needs your wallet signature')).toBeInTheDocument();
    expect(screen.getByText('An institution admin must sign this revocation.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revoke in MetaMask' })).toBeDisabled();
  });

  it('does not show wallet signing UI for server-signed certificates', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    mockApi({
      ...certificateFixture({ status: 'PENDING' }),
      anchoring: anchoring({ signingMode: 'CUSTODIAL', status: 'QUEUED' }),
    });
    open();
    expect(await screen.findByText('Anchoring on the blockchain')).toBeInTheDocument();
    expect(screen.queryByText(/needs your wallet signature/)).not.toBeInTheDocument();
  });
});

// keep the type import used when fixtures change shape
export type { SigningJob };
