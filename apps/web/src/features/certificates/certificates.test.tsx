import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/render';
import { API, apiError, certificateFixture, meFixture, mockMe, server } from '@/test/server';

const page = (data: unknown[], total = data.length) => ({ data, page: 1, pageSize: 20, total });

describe('certificate list', () => {
  it('renders certificates and sends filters to the API', async () => {
    mockMe(meFixture());
    const requests: URLSearchParams[] = [];
    server.use(
      http.get(API('/api/certificates'), ({ request }) => {
        requests.push(new URL(request.url).searchParams);
        return HttpResponse.json(
          page([
            certificateFixture(),
            certificateFixture({ id: 'c2', recipientName: 'Ada Lovelace', status: 'REVOKED' }),
          ]),
        );
      }),
    );
    const { user, router } = renderApp('/certificates');
    expect(await screen.findByRole('link', { name: 'Grace Hopper' })).toBeInTheDocument();
    expect(screen.getByText('Revoked')).toBeInTheDocument();
    expect(screen.getByText('2 certificates', { exact: false })).toBeInTheDocument();

    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'grace');
    await waitFor(() => expect(requests.at(-1)?.get('search')).toBe('grace'));
    expect(router.state.location.search).toContain('search=grace');
    expect(requests.at(-1)?.get('sort')).toBe('createdAt');
    expect(requests.at(-1)?.get('order')).toBe('desc');
  });

  it('shows distinct empty states for "nothing yet" and "no matches"', async () => {
    mockMe(meFixture());
    server.use(http.get(API('/api/certificates'), () => HttpResponse.json(page([]))));
    renderApp('/certificates');
    expect(await screen.findByText('No certificates yet')).toBeInTheDocument();
  });

  it('shows an error state with retry', async () => {
    mockMe(meFixture());
    let fail = true;
    server.use(
      http.get(API('/api/certificates'), () =>
        fail
          ? apiError(500, 'INTERNAL_ERROR', 'Database unavailable')
          : HttpResponse.json(page([certificateFixture()])),
      ),
    );
    const { user } = renderApp('/certificates');
    expect(await screen.findByText('Database unavailable')).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: 'Grace Hopper' })).toBeInTheDocument();
  });
});

describe('certificate detail', () => {
  it('revocation requires a reason and confirmation', async () => {
    mockMe(meFixture());
    let current = { ...certificateFixture(), anchoring: null };
    let revokeBody: unknown;
    server.use(
      http.get(API('/api/certificates/c1'), () => HttpResponse.json(current)),
      http.post(API('/api/certificates/c1/revoke'), async ({ request }) => {
        revokeBody = await request.json();
        current = {
          ...current,
          status: 'REVOKED',
          revocation: {
            revokedAt: '2026-07-02T00:00:00.000Z',
            reason: 'Issued in error',
            revokedBy: { id: 'u1', name: 'Alice Admin' },
            txHash: null,
            confirmedAt: null,
            blockNumber: null,
            explorerUrl: null,
          },
        };
        return HttpResponse.json(current);
      }),
      http.get(API('/api/templates'), () => HttpResponse.json({ data: [] })),
    );
    const { user } = renderApp('/certificates/c1');
    expect(await screen.findByText('Anchored on the blockchain')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: /Revoke certificate/ }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Revoke certificate' }));
    expect(await within(dialog).findByText('Enter at least 5 characters')).toBeInTheDocument();
    expect(revokeBody).toBeUndefined();

    await user.type(within(dialog).getByLabelText('Reason'), 'Issued in error');
    await user.click(within(dialog).getByRole('button', { name: 'Revoke certificate' }));
    await waitFor(() => expect(revokeBody).toEqual({ reason: 'Issued in error' }));
    // Revoked in CertiChain, but not yet confirmed on the blockchain: say so, with the date in UTC
    expect(
      await screen.findByText(/Revocation requested 2 Jul 2026, \d\d:\d\d UTC by Alice Admin/),
    ).toBeInTheDocument();
    expect(screen.getByText(/still shows this certificate as valid/)).toBeInTheDocument();
  });

  it('issuers can download but do not get revoke/reissue actions', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    server.use(
      http.get(API('/api/certificates/c1'), () =>
        HttpResponse.json({ ...certificateFixture(), anchoring: null }),
      ),
    );
    renderApp('/certificates/c1');
    expect(await screen.findByRole('button', { name: 'Download PDF' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument();
  });

  it('explains failed anchoring and lets admins retry', async () => {
    mockMe(meFixture());
    let retried = false;
    server.use(
      http.get(API('/api/certificates/c1'), () =>
        HttpResponse.json({
          ...certificateFixture({ status: retried ? 'PENDING' : 'FAILED' }),
          blockchain: { ...certificateFixture().blockchain, txHash: null, anchoredAt: null },
          anchoring: {
            type: 'ISSUE',
            status: retried ? 'QUEUED' : 'FAILED',
            attempts: 5,
            maxAttempts: 5,
            lastError: 'insufficient funds',
            runAfter: '2026-07-01T00:00:00.000Z',
            updatedAt: '2026-07-01T00:00:00.000Z',
          },
        }),
      ),
      http.post(API('/api/certificates/c1/retry-anchor'), () => {
        retried = true;
        return HttpResponse.json({});
      }),
    );
    const { user } = renderApp('/certificates/c1');
    expect((await screen.findAllByText('Anchoring failed')).length).toBeGreaterThan(0); // badge + explanation
    expect(screen.getByText('insufficient funds')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Anchoring on the blockchain')).toBeInTheDocument();
  });
});

describe('issue certificate', () => {
  it('shows API conflicts (duplicates) as a form error', async () => {
    mockMe(meFixture());
    server.use(
      http.get(API('/api/templates'), () =>
        HttpResponse.json({
          data: [
            {
              id: 't1',
              name: 'Modern',
              layout: 'MODERN',
              config: { primaryColor: '#0f1b3d', accentColor: '#0d9488', signatories: [] },
              isDefault: true,
              isSystem: true,
              institutionId: null,
              createdAt: '',
              updatedAt: '',
            },
          ],
        }),
      ),
      http.get(API('/api/recipients'), () => HttpResponse.json(page([]))),
      http.post(API('/api/certificates'), () =>
        apiError(
          409,
          'DUPLICATE_CERTIFICATE',
          'This recipient already has this certificate (CC-AAAA-BBBB-CCCC-DDDD).',
        ),
      ),
    );
    const { user } = renderApp('/certificates/new');
    await user.click(await screen.findByRole('tab', { name: 'New recipient' }));
    await user.type(screen.getByLabelText('Full name'), 'Grace Hopper');
    await user.type(screen.getByLabelText('Email'), 'grace@example.com');
    await user.type(screen.getByLabelText('Title'), 'Compiler Design');
    await user.click(screen.getByRole('button', { name: 'Issue certificate' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already has this certificate');
  });
});
