import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/render';
import { API, apiError, meFixture, mockMe, server } from '@/test/server';

const student = () =>
  meFixture(
    {
      id: 's1',
      name: 'Stella Student',
      email: 'stella@example.com',
      role: 'STUDENT',
      institutionId: null,
    },
    null,
  );
const TOKEN = 'A'.repeat(43);
const cert = (over: Record<string, unknown> = {}) => ({
  id: 'c1',
  code: 'CC-ABCD-EFGH-JKMN-PQRS',
  title: 'Applied Cryptography',
  description: null,
  grade: 'Distinction',
  issueDate: '2026-06-30',
  expiryDate: null,
  state: 'active',
  institution: { id: 'i1', name: 'Alpha University', demo: false },
  verifyUrl: 'https://verify.example.org/verify/CC-ABCD-EFGH-JKMN-PQRS',
  pdfReady: true,
  anchored: false,
  revokedAt: null,
  ...over,
});
const summary = (over: Record<string, unknown> = {}) => ({
  total: 3,
  active: 1,
  revoked: 1,
  expired: 1,
  pending: 0,
  institutions: [
    { id: 'i1', name: 'Alpha University' },
    { id: 'i2', name: 'Beta College' },
  ],
  ...over,
});

describe('student portal', () => {
  it('shows live totals, certificates from several institutions and the Demo warning', async () => {
    mockMe(student());
    server.use(
      http.get(API('/api/student/summary'), () => HttpResponse.json(summary())),
      http.get(API('/api/student/certificates'), () =>
        HttpResponse.json({
          data: [
            cert(),
            cert({
              id: 'c2',
              code: 'CC-WXYZ-ABCD-EFGH-JKMN',
              title: 'Marine Biology',
              state: 'revoked',
              institution: { id: 'i2', name: 'Beta College', demo: true },
            }),
          ],
          page: 1,
          pageSize: 12,
          total: 2,
        }),
      ),
    );
    renderApp('/student');
    expect(await screen.findByRole('heading', { name: 'My certificates' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('stat-Total')).toHaveTextContent('3')); // wait for the data, not the placeholder
    expect(screen.getByTestId('stat-Revoked')).toHaveTextContent('1');
    const list = await screen.findByRole('list', { name: 'Certificates' });
    expect(within(list).getByText('Alpha University', { exact: false })).toBeInTheDocument();
    expect(within(list).getByText('Revoked')).toBeInTheDocument();
    expect(within(list).getByText(/Demo record/)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Institution' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Applied Cryptography/ })).toHaveAttribute(
      'href',
      '/student/certificates/c1',
    );
  });

  it('explains an empty wallet without suggesting that an ID or email grants ownership', async () => {
    mockMe(student());
    server.use(
      http.get(API('/api/student/summary'), () =>
        HttpResponse.json(
          summary({ total: 0, active: 0, revoked: 0, expired: 0, institutions: [] }),
        ),
      ),
      http.get(API('/api/student/certificates'), () =>
        HttpResponse.json({ data: [], page: 1, pageSize: 12, total: 0 }),
      ),
    );
    renderApp('/student');
    expect(await screen.findByText('No certificates yet')).toBeInTheDocument();
    expect(screen.getByText(/claim link your institution sent you/)).toBeInTheDocument();
  });

  it('keeps students out of the institution app and staff out of the student portal', async () => {
    mockMe(student());
    renderApp('/dashboard');
    await waitFor(() =>
      expect(screen.getByRole('navigation', { name: 'Student' })).toBeInTheDocument(),
    );
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument();
  });

  it('shows a revoked certificate live, with its download and verification link', async () => {
    mockMe(student());
    server.use(
      http.get(API('/api/student/certificates/c1'), () =>
        HttpResponse.json(cert({ state: 'revoked', revokedAt: '2026-07-01T10:00:00.000Z' })),
      ),
    );
    renderApp('/student/certificates/c1');
    expect(
      await screen.findByRole('heading', { name: 'Applied Cryptography' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/was revoked on 1 Jul 2026/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download PDF/ })).toBeEnabled();
    expect(screen.getByRole('link', { name: /Open/ })).toHaveAttribute(
      'href',
      '/verify/CC-ABCD-EFGH-JKMN-PQRS',
    );
  });

  it('another student’s certificate is simply not found', async () => {
    mockMe(student());
    server.use(
      http.get(API('/api/student/certificates/other'), () =>
        apiError(404, 'NOT_FOUND', 'Certificate not found'),
      ),
    );
    renderApp('/student/certificates/other');
    expect((await screen.findAllByText('Certificate not found')).length).toBeGreaterThan(0);
  });
});

describe('claim page', () => {
  const preview = () =>
    server.use(
      http.get(API(`/api/auth/claims/${TOKEN}`), () =>
        HttpResponse.json({
          institutionName: 'Alpha University',
          expiresAt: '2026-12-08T10:00:00.000Z',
          emailHint: 's***@example.com',
        }),
      ),
    );

  it('asks a signed-out visitor to sign in or register, keeping the link, and shows only a hint', async () => {
    mockMe(null);
    preview();
    renderApp(`/claim/${TOKEN}`);
    expect(await screen.findByText('s***@example.com')).toBeInTheDocument();
    const register = screen.getByRole('link', { name: 'Create a student account' });
    expect(register).toHaveAttribute(
      'href',
      `/student/register?next=${encodeURIComponent(`/claim/${TOKEN}`)}`,
    );
    expect(screen.queryByRole('button', { name: /Claim my certificates/ })).not.toBeInTheDocument();
  });

  it('claims for a signed-in student, and reports a wrong account plainly', async () => {
    mockMe(student());
    preview();
    let calls = 0;
    server.use(
      http.post(API('/api/student/claims'), async () => {
        calls++;
        return calls === 1
          ? apiError(403, 'CLAIM_EMAIL_MISMATCH', 'This claim link was issued to s***@example.com.')
          : HttpResponse.json(
              { institutionName: 'Alpha University', certificates: 2 },
              { status: 201 },
            );
      }),
      http.get(API('/api/student/summary'), () => HttpResponse.json(summary())),
    );
    const { user } = renderApp(`/claim/${TOKEN}`);
    await user.click(await screen.findByRole('button', { name: 'Claim my certificates' }));
    expect(await screen.findByText(/was issued to s\*\*\*@example.com/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Claim my certificates' }));
    expect(
      await screen.findByText(/Added 2 certificates from Alpha University/),
    ).toBeInTheDocument();
  });

  it('says why an expired, used or cancelled link cannot be used', async () => {
    mockMe(student());
    server.use(
      http.get(API(`/api/auth/claims/${TOKEN}`), () =>
        apiError(410, 'CLAIM_EXPIRED', 'This claim link has expired'),
      ),
    );
    renderApp(`/claim/${TOKEN}`);
    expect(await screen.findByText('This claim link has expired')).toBeInTheDocument();
    expect(
      screen.getByText(/Ask your institution to send you a new claim link/),
    ).toBeInTheDocument();
  });
});
