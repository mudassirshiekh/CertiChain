import type { SecurityAnalysis } from '@certichain/shared';
import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/render';
import { API, server } from '@/test/server';
import { reportFile } from './api';
import { SecurityAnalysisPanel } from './SecurityAnalysis';

const CODE = 'CC-ABCD-EFGH-JKMN-PQRS';
const HASH = `0x${'ab'.repeat(32)}`;
const analysis = (over: Partial<SecurityAnalysis> = {}): SecurityAnalysis => ({
  inputs: { certificateId: true, pdfFingerprint: false },
  verdict: 'REGISTERED_ID_ONLY',
  headline: 'Registered and not revoked (PDF not checked)',
  summary: 'Because no PDF was provided, this does not show that a particular PDF is genuine.',
  demo: true,
  code: CODE,
  institutionName: 'CertiChain Demo Academy',
  reports: 2,
  generatedAt: '2026-12-01T10:00:00.000Z',
  disclaimer: 'This is not a legal determination.',
  checks: [
    {
      id: 'registration',
      title: 'Blockchain registration',
      status: 'PASSED',
      explanation: 'Registered.',
      evidence: ['Block 145802363'],
    },
    {
      id: 'pdf',
      title: 'PDF integrity',
      status: 'NOT_CHECKED',
      explanation: 'Only the certificate ID was provided.',
      evidence: [],
    },
    {
      id: 'expiry',
      title: 'Expiry',
      status: 'WARNING',
      explanation: 'Expired per the record.',
      evidence: [],
    },
    {
      id: 'receipt',
      title: 'Transaction receipt',
      status: 'UNAVAILABLE',
      explanation: 'Could not be read just now.',
      evidence: [],
    },
    {
      id: 'revocation',
      title: 'Revocation',
      status: 'FAILED',
      explanation: 'Revoked.',
      evidence: [],
    },
  ],
  ...over,
});

describe('security analysis', () => {
  it('runs only when asked, shows each status, never calls an ID-only result an original, and keeps the Demo warning', async () => {
    let asked: URLSearchParams | null = null;
    server.use(
      http.get(API('/api/public/verify/analysis'), ({ request }) => {
        asked = new URL(request.url).searchParams;
        return HttpResponse.json(analysis());
      }),
    );
    const { user } = renderApp('/x', <SecurityAnalysisPanel code={CODE} />, '/x');
    expect(asked).toBeNull();
    expect(screen.getByText(/the PDF is not compared/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Run security analysis' }));
    expect(await screen.findByText('Demo, not genuine')).toBeInTheDocument();
    expect(screen.queryByText('Original')).not.toBeInTheDocument();
    for (const label of ['Passed', 'Not checked', 'Warning', 'Unavailable', 'Failed']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(screen.getByText(/Demo record/)).toBeInTheDocument();
    expect(screen.getByText(/2 anonymous verifier reports are on record/)).toBeInTheDocument();
    expect(asked!.get('code')).toBe(CODE);
    expect(asked!.get('fileHash')).toBeNull();
  });

  it.each([
    ['PASSED', 'Original'],
    ['WARNING', 'Issuer not confirmed'],
    ['UNAVAILABLE', 'Issuer not confirmed'],
  ] as const)('labels an intact file by the issuer check as well (%s)', async (status, label) => {
    const issuer = {
      id: 'issuer' as const,
      title: 'Issuer trust',
      status,
      explanation: 'x',
      evidence: [],
    };
    server.use(
      http.get(API('/api/public/verify/analysis'), () =>
        HttpResponse.json(analysis({ verdict: 'ORIGINAL', demo: false, checks: [issuer] })),
      ),
    );
    const { user } = renderApp('/x', <SecurityAnalysisPanel code={CODE} />, '/x');
    await user.click(screen.getByRole('button', { name: 'Run security analysis' }));
    expect(await screen.findByText(label)).toBeInTheDocument();
  });

  it('sends only the PDF fingerprint, and reports an unreachable analysis honestly', async () => {
    let asked: URLSearchParams | null = null;
    server.use(
      http.get(API('/api/public/verify/analysis'), ({ request }) => {
        asked = new URL(request.url).searchParams;
        return HttpResponse.json({ error: { message: 'Upstream failure' } }, { status: 502 });
      }),
    );
    const { user } = renderApp('/x', <SecurityAnalysisPanel fileHash={HASH} />, '/x');
    expect(screen.getByText(/never uploaded/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Run security analysis' }));
    expect(await screen.findByText('Could not run the analysis')).toBeInTheDocument();
    expect(asked!.get('fileHash')).toBe(HASH);
    expect(screen.queryByText('Original')).not.toBeInTheDocument();
  });

  it('files an anonymous report, and the downloadable report holds only the permitted fields', async () => {
    let posted: unknown = null;
    server.use(
      http.get(API('/api/public/verify/analysis'), () => HttpResponse.json(analysis())),
      http.post(API('/api/public/verify/report'), async ({ request }) => {
        posted = await request.json();
        return HttpResponse.json({ received: true, duplicate: false }, { status: 201 });
      }),
    );
    const { user } = renderApp('/x', <SecurityAnalysisPanel code={CODE} />, '/x');
    await user.click(screen.getByRole('button', { name: 'Run security analysis' }));
    await user.click(await screen.findByRole('button', { name: 'Report this certificate' }));
    await user.selectOptions(screen.getByLabelText('What looks wrong?'), 'WRONG_DETAILS');
    await user.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByText(/recorded without any personal details/)).toBeInTheDocument();
    expect(posted).toMatchObject({ code: CODE, reason: 'WRONG_DETAILS' });

    const text = await reportFile(analysis()).text();
    const file = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(file).sort()).toEqual(
      [
        'certificateId',
        'checks',
        'demo',
        'disclaimer',
        'generatedAt',
        'headline',
        'inputsProvided',
        'institution',
        'report',
        'summary',
        'verdict',
        'verifierReportsOnRecord',
      ].sort(),
    );
    expect(text).not.toMatch(/recipient|email|fileHash/i);
  });
});
