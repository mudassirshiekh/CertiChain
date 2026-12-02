import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/render';
import { API, apiError, meFixture, mockMe, server } from '@/test/server';
import { formatNative } from './api';

const analytics = (over: Record<string, unknown> = {}) => ({
  range: { from: null, to: null },
  isDemo: false,
  generatedAt: '2026-12-01T00:00:00.000Z',
  sources: { database: 'DB source text', blockchain: 'Chain source text' },
  totals: { total: 12, anchored: 10, active: 7, revoked: 2, expired: 1, pending: 2, failed: 0 },
  issuance: {
    daily: [
      { period: '2026-11-30', count: 5 },
      { period: '2026-12-01', count: 7 },
    ],
    monthly: [{ period: '2026-11', count: 12 }],
  },
  byCourse: [
    { label: 'Data Science', count: 8 },
    { label: 'Ethics', count: 4 },
  ],
  byTemplate: [{ label: 'Royal Premium', count: 12 }],
  verification: {
    total: 9,
    byMethod: { ID: 3, QR: 5, UPLOAD: 1 },
    byResult: { VALID: 8, REVOKED: 1 },
    daily: [{ period: '2026-12-01', count: 9 }],
    note: 'Verification note',
  },
  claims: {
    recipients: 10,
    recipientsWithCertificates: 8,
    claimedRecipients: 4,
    claimRate: 0.5,
    invitations: { sent: 6, used: 4, pending: 1, expired: 1, cancelled: 0 },
  },
  blockchain: {
    issueTransactions: 3,
    revokeTransactions: 1,
    totalTransactions: 4,
    certificatesAnchored: 10,
    certificatesPerTransaction: 3.3,
    fees: [
      {
        chainId: 11155111,
        chainName: 'Sepolia',
        symbol: 'ETH',
        testnet: true,
        transactions: 4,
        withRecordedFee: 3,
        gasUsed: '300000',
        feeWei: '1500000000000000',
      },
    ],
    feeNote: 'Fee note',
  },
  ...over,
});

describe('analytics page', () => {
  it('shows totals, charts, claims and honest blockchain fee labelling', async () => {
    mockMe(meFixture());
    let query = '';
    server.use(
      http.get(API('/api/analytics'), ({ request }) => {
        query = new URL(request.url).search;
        return HttpResponse.json(analytics());
      }),
    );
    renderApp('/analytics');
    expect(await screen.findByRole('heading', { name: 'Analytics' })).toBeInTheDocument();
    expect(await screen.findByText('Total issued')).toBeInTheDocument();
    expect(query).toMatch(/from=\d{4}-\d{2}-\d{2}/); // default: last 90 days
    expect(screen.getByText('Data Science')).toBeInTheDocument();
    expect(screen.getByText('Royal Premium')).toBeInTheDocument();
    expect(screen.getByText('Certificate ID')).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument();
    const fees = screen.getByRole('table', { name: /recorded transaction fees/i });
    expect(within(fees).getByText('Sepolia')).toBeInTheDocument();
    expect(within(fees).getByText('3 of 4')).toBeInTheDocument();
    expect(within(fees).getByText(/0\.0015 ETH/)).toBeInTheDocument();
    expect(within(fees).getByText(/no real value/)).toBeInTheDocument();
    expect(screen.getByText('Chain source text')).toBeInTheDocument();
    expect(screen.getByText('Fee note')).toBeInTheDocument();
    expect(screen.getAllByText('Database records').length).toBeGreaterThan(0);
  }, 30_000);

  it('refetches for a preset and for a custom range, and refuses a reversed one', async () => {
    mockMe(meFixture());
    const seen: string[] = [];
    server.use(
      http.get(API('/api/analytics'), ({ request }) => {
        seen.push(new URL(request.url).search);
        return HttpResponse.json(analytics());
      }),
    );
    const user = userEvent.setup();
    renderApp('/analytics');
    await screen.findByText('Total issued');
    await user.click(screen.getByRole('button', { name: 'All time' }));
    await waitFor(() => expect(seen.at(-1)).toBe(''));
    await user.click(screen.getByRole('button', { name: 'Custom' }));
    await user.type(screen.getByLabelText('From'), '2026-05-02');
    await user.type(screen.getByLabelText('To'), '2026-05-01');
    expect(await screen.findByRole('alert')).toHaveTextContent(/must not be after/i);
    expect(screen.getByRole('button', { name: /export csv/i })).toBeDisabled();
  });

  it('shows empty, demo and error states', async () => {
    mockMe(meFixture());
    server.use(
      http.get(API('/api/analytics'), () =>
        HttpResponse.json(
          analytics({
            isDemo: true,
            totals: {
              total: 0,
              anchored: 0,
              active: 0,
              revoked: 0,
              expired: 0,
              pending: 0,
              failed: 0,
            },
            verification: {
              total: 0,
              byMethod: { ID: 0, QR: 0, UPLOAD: 0 },
              byResult: {},
              daily: [],
              note: 'n',
            },
            byCourse: [],
            blockchain: { ...analytics().blockchain, fees: [], totalTransactions: 0 },
          }),
        ),
      ),
    );
    renderApp('/analytics');
    expect(await screen.findByText('Nothing to show for this period')).toBeInTheDocument();
    expect(screen.getAllByText(/Demo institution/).length).toBeGreaterThan(0);
    expect(screen.getByText(/No anchoring transactions/)).toBeInTheDocument();
  });

  it('reports a failure with a retry', async () => {
    mockMe(meFixture());
    server.use(http.get(API('/api/analytics'), () => apiError(500, 'INTERNAL_ERROR', 'Boom')));
    renderApp('/analytics');
    expect(await screen.findByText('Could not load this')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});

describe('formatNative', () => {
  it('formats wei exactly without floating point', () => {
    expect(formatNative('0')).toBe('0');
    expect(formatNative('1500000000000000')).toBe('0.0015');
    expect(formatNative('1000000000000000000')).toBe('1');
    expect(formatNative('123456789012345678901')).toBe('123.456789');
  });
});
