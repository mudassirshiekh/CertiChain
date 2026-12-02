import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it } from 'vitest';
import type { BatchDetail, BatchSigning, BatchSigningChunk } from '@/lib/types';
import type { Eip1193Provider } from '@/lib/wallet';
import { renderApp } from '@/test/render';
import { API, meFixture, mockMe, server } from '@/test/server';

/** SIMULATED MetaMask and API. Server-side chunk verification is covered by the API tests on a local chain. */
const WALLET = `0x${'ab'.repeat(20)}`;
const REGISTRY = `0x${'5f'.repeat(20)}`;
const hashFor = (n: number) => `0x${String(n).repeat(64)}`;

afterEach(() => {
  delete window.ethereum;
});

function provider(rejectOn: number[] = []) {
  const sends: { gas?: string; data: string }[] = [];
  const p = {
    isMetaMask: true,
    async request({ method, params }: { method: string; params?: unknown }) {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [WALLET];
      if (method === 'eth_chainId') return '0x7a69';
      if (method === 'eth_sendTransaction') {
        const tx = (params as { gas?: string; data: string }[])[0]!;
        sends.push(tx);
        if (rejectOn.includes(sends.length)) {
          throw Object.assign(new Error('rejected'), { code: 4001 });
        }
        return hashFor(sends.length);
      }
      return null;
    },
    on() {},
    removeListener() {},
  } as unknown as Eip1193Provider;
  return { p, sends };
}

const chunk = (n: number, status: BatchSigningChunk['status'] = 'AWAITING_SIGNATURE') =>
  ({
    id: `job${n}`,
    status,
    certificates: 50,
    txHash: status === 'CONFIRMED' ? hashFor(n) : null,
    signerAddress: status === 'CONFIRMED' ? WALLET : null,
    explorerUrl: status === 'CONFIRMED' ? `https://explorer.test/tx/${n}` : null,
    lastError: null,
  }) satisfies BatchSigningChunk;

const signingOf = (chunks: BatchSigningChunk[], preparing = 0): BatchSigning => ({
  chunks,
  total: chunks.length,
  awaiting: chunks.filter((c) => c.status === 'AWAITING_SIGNATURE').length,
  submitted: chunks.filter((c) => c.status === 'SUBMITTED').length,
  confirmed: chunks.filter((c) => c.status === 'CONFIRMED').length,
  preparing,
});

const batchOf = (signing: BatchSigning | null): BatchDetail => ({
  id: 'b1',
  fileName: 'cohort.csv',
  status: 'PROCESSING',
  totalRows: 150,
  validRows: 150,
  invalidCount: 0,
  successCount: 0,
  failedCount: 0,
  confirmBy: null,
  createdAt: '2026-11-30T00:00:00.000Z',
  updatedAt: '2026-11-30T00:00:00.000Z',
  template: { id: 't1', name: 'Modern', layout: 'MODERN' },
  createdBy: { id: 'u1', name: 'Ian Issuer' },
  errors: [],
  certificates: { PENDING: 150, ISSUED: 0, FAILED: 0, REVOKED: 0 },
  signing,
});

/** A stateful stand-in for the API: each reported hash confirms its chunk. */
function mockApi(initial: BatchSigningChunk[], preparing = 0) {
  let chunks = initial;
  const prepared: string[] = [];
  server.use(
    http.get(API('/api/batches/b1'), () =>
      HttpResponse.json(batchOf(chunks.length ? signingOf(chunks, preparing) : null)),
    ),
    http.get(API('/api/anchoring/jobs'), () => HttpResponse.json({ data: [] })),
    http.post(API('/api/anchoring/jobs/:id/transaction'), ({ params }) => {
      prepared.push(String(params.id));
      return HttpResponse.json({
        chainId: 31337,
        to: REGISTRY,
        data: '0xfeedbeef',
        summary: 'Anchor 50 certificates on-chain',
        wallet: WALLET,
        deadline: '2026-11-30T01:00:00.000Z',
        count: 50,
        gas: '3000000',
        gasLimit: '3600000',
        maxFeeWei: '36000000000000000',
        balanceWei: '100000000000000000000',
      });
    }),
    http.post(API('/api/anchoring/jobs/:id/submitted'), ({ params }) => {
      const n = Number(String(params.id).replace('job', ''));
      chunks = chunks.map((c) => (c.id === params.id ? chunk(n, 'CONFIRMED') : c));
      return HttpResponse.json({ id: params.id, status: 'CONFIRMED', txHash: hashFor(n) });
    }),
  );
  return { prepared };
}

const open = () => renderApp('/batches/b1');

describe('wallet-signed bulk batch', () => {
  it('shows every chunk, signs them one at a time, and tracks progress', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    mockApi([chunk(1), chunk(2), chunk(3)]);
    const mm = provider();
    window.ethereum = mm.p;
    const { user } = open();

    expect(await screen.findByText(/0 of 3 signatures confirmed/)).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Signature chunks' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('Chunk 2 of 3')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sign chunk 1 in MetaMask' }));
    expect(await screen.findByText(/1 of 3 signatures confirmed/)).toBeInTheDocument();
    // Gas measured by the server is handed to MetaMask (0x36ee80 = 3,600,000)
    expect(mm.sends[0]).toMatchObject({ data: '0xfeedbeef', gas: '0x36ee80' });
    expect(
      within(screen.getByRole('list', { name: 'Signature chunks' })).getByRole('link', {
        name: 'View chunk 1 transaction in the explorer',
      }),
    ).toHaveAttribute('href', 'https://explorer.test/tx/1');
    expect(screen.getByRole('button', { name: 'Sign chunk 2 in MetaMask' })).toBeEnabled();
  });

  it('signs all remaining chunks in order, and stops at a rejection without skipping any', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    const api = mockApi([chunk(1), chunk(2), chunk(3)]);
    const mm = provider([2]); // the second approval is rejected
    window.ethereum = mm.p;
    const { user } = open();

    await user.click(await screen.findByRole('button', { name: 'Sign all 3 remaining' }));
    expect(await screen.findByText('You cancelled the request in MetaMask.')).toBeInTheDocument();
    expect(api.prepared).toEqual(['job1', 'job2']); // chunk 3 was never asked for
    expect(await screen.findByText(/1 of 3 signatures confirmed/)).toBeInTheDocument();

    // Resume: the rejected chunk is offered again, not skipped
    expect(screen.getByRole('button', { name: 'Sign again' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Sign again' }));
    await waitFor(() =>
      expect(screen.getByText(/2 of 3 signatures confirmed/)).toBeInTheDocument(),
    );
    expect(api.prepared).toEqual(['job1', 'job2', 'job2']);
  });

  it('shows documents still being generated, and a finished state when every chunk is signed', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    mockApi([chunk(1, 'CONFIRMED'), chunk(2, 'CONFIRMED')], 20);
    window.ethereum = provider().p;
    open();
    expect(
      await screen.findByText(/Generating documents for 20 more certificates/),
    ).toBeInTheDocument();
    expect(screen.getByText(/2 of 2 signatures confirmed/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sign chunk/ })).not.toBeInTheDocument();
  });

  it('shows nothing for server-signed batches', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    mockApi([]);
    open();
    expect(await screen.findByText('cohort.csv')).toBeInTheDocument();
    expect(screen.queryByText('Wallet signatures')).not.toBeInTheDocument();
  });
});
