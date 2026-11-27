import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { Batch, BatchValidation } from '@/lib/types';
import { renderApp } from '@/test/render';
import { API, apiError, meFixture, mockMe, server } from '@/test/server';

const batch: Batch = {
  id: 'b1',
  fileName: 'graduates.csv',
  status: 'VALIDATED',
  totalRows: 3,
  validRows: 2,
  invalidCount: 1,
  successCount: 0,
  failedCount: 0,
  confirmBy: '2026-07-02T00:00:00.000Z',
  createdAt: '2026-07-01T00:00:00.000Z',
  updatedAt: '2026-07-01T00:00:00.000Z',
  template: { id: 't1', name: 'Modern', layout: 'MODERN' },
  createdBy: { id: 'u1', name: 'Alice Admin' },
};

const validation: BatchValidation = {
  batch,
  errors: [{ row: 4, field: 'recipient_email', message: 'Enter a valid email address' }],
  warnings: [],
  duplicateOfBatchId: null,
  preview: [
    {
      row: 2,
      recipientName: 'Ada Lovelace',
      email: 'ada@example.com',
      title: 'Data Science',
      description: null,
      grade: null,
      issueDate: '2026-06-30',
      expiryDate: null,
      externalRef: null,
    },
    {
      row: 3,
      recipientName: 'Alan Turing',
      email: 'alan@example.com',
      title: 'Data Science',
      description: null,
      grade: null,
      issueDate: '2026-06-30',
      expiryDate: null,
      externalRef: null,
    },
  ],
};

function setup() {
  mockMe(meFixture());
  let uploadType: string | null = null;
  let confirmBody: unknown;
  server.use(
    http.get(API('/api/templates'), () => HttpResponse.json({ data: [] })),
    http.post(API('/api/batches/validate'), ({ request }) => {
      // jsdom's FormData cannot be re-parsed by Node's fetch, so assert on the multipart header
      uploadType = request.headers.get('content-type');
      return HttpResponse.json(validation, { status: 201 });
    }),
    http.post(API('/api/batches/b1/confirm'), async ({ request }) => {
      confirmBody = await request.json();
      return HttpResponse.json(
        {
          ...batch,
          status: 'PROCESSING',
          errors: validation.errors,
          certificates: { PENDING: 2, ISSUED: 0, FAILED: 0, REVOKED: 0 },
        },
        { status: 202 },
      );
    }),
    http.get(API('/api/batches/b1'), () =>
      HttpResponse.json({
        ...batch,
        status: 'PROCESSING',
        errors: validation.errors,
        certificates: { PENDING: 1, ISSUED: 1, FAILED: 0, REVOKED: 0 },
      }),
    ),
  );
  return { uploadType: () => uploadType, confirmBody: () => confirmBody };
}

const csvFile = () =>
  new File(['recipient_name,recipient_email,title,issue_date\n'], 'graduates.csv', {
    type: 'text/csv',
  });

describe('bulk issuance', () => {
  it('rejects non-CSV files before uploading', async () => {
    setup();
    renderApp('/batches/new');
    // user-event honours the accept attribute, so bypass it to simulate a user forcing another type
    fireEvent.change(await screen.findByLabelText('Choose CSV file'), {
      target: { files: [new File(['x'], 'sheet.xlsx')] },
    });
    expect(screen.getByText('Choose a .csv file.')).toBeInTheDocument();
  });

  it('validates, lists row errors, requires explicit skip consent, then confirms', async () => {
    const api = setup();
    const { user, router } = renderApp('/batches/new');
    await user.upload(await screen.findByLabelText('Choose CSV file'), csvFile());
    await user.click(screen.getByRole('button', { name: 'Validate file' }));

    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(api.uploadType()).toMatch(/^multipart\/form-data/);

    const issue = screen.getByRole('button', { name: 'Issue 2 certificates' });
    expect(issue).toBeDisabled(); // invalid rows present → consent required
    await user.click(screen.getByRole('checkbox'));
    expect(issue).toBeEnabled();

    await user.click(issue);
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Issue certificates' }));
    await waitFor(() => expect(api.confirmBody()).toEqual({ skipInvalid: true }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/batches/b1'));
    expect(await screen.findByText('1 of 2 certificates finished')).toBeInTheDocument();
  });

  it('shows every problem when no row can be issued', async () => {
    mockMe(meFixture());
    server.use(
      http.get(API('/api/templates'), () => HttpResponse.json({ data: [] })),
      http.post(API('/api/batches/validate'), () =>
        apiError(400, 'NO_VALID_ROWS', 'No rows in this file can be issued', {
          errors: [
            { row: 2, field: 'issue_date', message: 'Issue date cannot be in the future' },
            { row: 3, message: 'Already issued as CC-AAAA-BBBB-CCCC-DDDD' },
          ],
        }),
      ),
    );
    const { user } = renderApp('/batches/new');
    await user.upload(await screen.findByLabelText('Choose CSV file'), csvFile());
    await user.click(screen.getByRole('button', { name: 'Validate file' }));
    expect(await screen.findByText('Issue date cannot be in the future')).toBeInTheDocument();
    expect(screen.getByText('Already issued as CC-AAAA-BBBB-CCCC-DDDD')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Issue \d/ })).not.toBeInTheDocument();
  });
});
