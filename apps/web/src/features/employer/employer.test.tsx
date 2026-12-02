import type { EmployerBatchResponse, EmployerResult, EmployerStatus } from '@certichain/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/render';
import { API, server } from '@/test/server';
import { EmployerPage } from './EmployerPage';
import { extractCodes, filterResults, resultsToCsv } from './lib';

const A = 'CC-AAAA-BBBB-CCCC-DDDD';
const B = 'CC-EEEE-FFFF-GGGG-HHHH';
const C = 'CC-JJJJ-KKKK-MMMM-NNNN';

const result = (i: number, status: EmployerStatus, over: Partial<EmployerResult> = {}) =>
  ({
    index: i,
    label: null,
    inputCode: [A, B, C][i] ?? null,
    pdfProvided: false,
    status,
    pdfMatched: false,
    analysis: null,
    code: [A, B, C][i] ?? null,
    institution: { name: 'Alpha University', standing: 'VERIFIED', profileSlug: 'alpha' },
    chain: null,
    error: null,
    ...over,
  }) as EmployerResult;

const batch = (results: EmployerResult[]): EmployerBatchResponse => {
  const summary = Object.fromEntries(
    ['VALID', 'DEMO', 'REVOKED', 'EXPIRED', 'MODIFIED', 'PENDING', 'UNKNOWN', 'INCONCLUSIVE'].map(
      (s) => [s, results.filter((r) => r.status === s).length],
    ),
  ) as EmployerBatchResponse['summary'];
  return {
    generatedAt: '2026-12-02T10:00:00.000Z',
    results,
    summary,
    limitations: ['Not a legal determination.'],
  };
};
const serve = (b: EmployerBatchResponse) =>
  server.use(http.post(API('/api/public/employer/verify'), () => HttpResponse.json(b)));

describe('employer helpers', () => {
  it('extracts unique, upper-cased IDs from any text or CSV', () => {
    expect(extractCodes(`name,id\nAnn,${A.toLowerCase()}\nBo,${B};${A}\nbad,CC-OOOO-1111`)).toEqual(
      [A, B],
    );
  });

  it('neutralises spreadsheet formulas in exported CSV and keeps the disclaimer', () => {
    const r = result(0, 'VALID', { label: '=HYPERLINK("http://evil")' });
    const csv = resultsToCsv(batch([r]), [r]);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csv).toMatch(/not a legal determination/);
  });

  it('filters by status and free text', () => {
    const rs = [result(0, 'VALID'), result(1, 'REVOKED', { label: 'bob.pdf' })];
    expect(filterResults(rs, 'REVOKED', '')).toHaveLength(1);
    expect(filterResults(rs, 'ALL', 'bob')).toHaveLength(1);
    expect(filterResults(rs, 'VALID', 'bob')).toHaveLength(0);
  });
});

describe('employer portal', () => {
  it('validates a single ID before asking the server anything', async () => {
    const { user } = renderApp('/employers', <EmployerPage />, '/employers');
    await user.type(screen.getByLabelText('Certificate ID'), 'nonsense');
    await user.click(screen.getByRole('button', { name: /^Verify$/ }));
    expect(await screen.findByText(/not a valid certificate ID/)).toBeInTheDocument();
  });

  it('shows a dashboard by status, filters and searches, and never counts Demo as valid', async () => {
    serve(
      batch([
        result(0, 'VALID'),
        result(1, 'DEMO', {
          analysis: { demo: true } as EmployerResult['analysis'],
        }),
        result(2, 'REVOKED'),
      ]),
    );
    const { user } = renderApp('/employers', <EmployerPage />, '/employers');
    await user.click(screen.getByRole('tab', { name: 'Bulk verification' }));
    await user.click(screen.getByLabelText('Paste certificate IDs'));
    await user.paste(`${A}\n${B}\n${C}`);
    expect(screen.getByText(/3 IDs and 0 PDFs \(3\/50\)/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Verify all' }));

    const filter = await screen.findByRole('group', { name: 'Filter by status' });
    expect(within(filter).getByRole('button', { name: /Valid/ })).toHaveTextContent('1');
    expect(within(filter).getByRole('button', { name: /Demo/ })).toHaveTextContent('1');
    expect(screen.getAllByRole('alert')[0]).toHaveTextContent(/not counted as valid/);

    await user.click(within(filter).getByRole('button', { name: /Revoked/ }));
    const list = screen.getByRole('list', { name: 'Results' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(within(list).getByText(C)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await user.type(screen.getByLabelText('Search results'), 'eeee');
    expect(
      within(screen.getByRole('list', { name: 'Results' })).getAllByRole('listitem'),
    ).toHaveLength(1);
  });

  it('exports the filtered rows as CSV', async () => {
    serve(batch([result(0, 'VALID'), result(1, 'REVOKED')]));
    const create = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() }));
    const { user } = renderApp('/employers', <EmployerPage />, '/employers');
    await user.type(screen.getByLabelText('Certificate ID'), A);
    await user.click(screen.getByRole('button', { name: /^Verify$/ }));
    await screen.findByRole('group', { name: 'Filter by status' });
    await user.click(screen.getByRole('button', { name: /Download CSV/ }));
    expect(create).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('refuses more than the batch limit locally', async () => {
    const { user } = renderApp('/employers', <EmployerPage />, '/employers');
    await user.click(screen.getByRole('tab', { name: 'Bulk verification' }));
    const many = Array.from(
      { length: 51 },
      (_, i) =>
        `CC-AAAA-BBBB-CCCC-${'DEFG'[i % 4]}${'HJKM'[Math.floor(i / 4) % 4]}${'NPQR'[Math.floor(i / 16) % 4]}${'STUV'[Math.floor(i / 64)]}`,
    ).join('\n');
    await user.click(screen.getByLabelText('Paste certificate IDs'));
    await user.paste(many);
    expect(screen.getByRole('button', { name: 'Verify all' })).toBeDisabled();
  });

  it('says plainly when the server cannot be reached and shows no results', async () => {
    server.use(
      http.post(API('/api/public/employer/verify'), () =>
        HttpResponse.json({ error: { code: 'X', message: 'down' } }, { status: 503 }),
      ),
    );
    const { user } = renderApp('/employers', <EmployerPage />, '/employers');
    await user.type(screen.getByLabelText('Certificate ID'), A);
    await user.click(screen.getByRole('button', { name: /^Verify$/ }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.queryByRole('group', { name: 'Filter by status' })).not.toBeInTheDocument();
  });
});
