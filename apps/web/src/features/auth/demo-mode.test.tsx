import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { VerifyPage } from '@/features/verify/VerifyPage';
import { mockRegistry } from '@/test/chain-mock';
import { mockVerifyApi } from '@/test/verify-api';
import { renderApp } from '@/test/render';
import { API, meFixture, mockMe, server } from '@/test/server';

/** Demo Mode labels in the UI. The server decides everything; the browser only displays it. */
const CODE = 'CC-ABCD-EFGH-JKMN-PQRS';

const walletsStub = () =>
  server.use(
    http.get(API('/api/wallets'), () =>
      HttpResponse.json({ wallets: [], hasPassword: true, maxWallets: 3, recentAuthUntil: '' }),
    ),
  );

describe('demo mode in the interface', () => {
  it('labels a demo institution everywhere in the app shell', async () => {
    mockMe(meFixture({ role: 'ISSUER' }, { isDemo: true }));
    walletsStub();
    renderApp('/settings');
    expect(await screen.findByText('Demo sandbox.')).toBeInTheDocument();
    expect(screen.getByText(/labelled unverified test records/)).toBeInTheDocument();
  });

  it('shows no demo label for a verified institution', async () => {
    mockMe(meFixture({ role: 'ISSUER' }, { isDemo: false }));
    walletsStub();
    renderApp('/settings');
    await screen.findByRole('heading', { name: 'Settings' });
    expect(screen.queryByText('Demo sandbox.')).not.toBeInTheDocument();
  });

  it('tells people on the sign-up page that Demo Mode creates an unverified sandbox', async () => {
    mockMe(null);
    server.use(http.get(API('/api/auth/config'), () => HttpResponse.json({ demoMode: true })));
    renderApp('/register');
    expect(await screen.findByText(/Demo Mode is on/)).toBeInTheDocument();
    expect(screen.getByText(/approved automatically/)).toBeInTheDocument();
  });

  it('keeps the normal approval wording when Demo Mode is off', async () => {
    mockMe(null);
    server.use(http.get(API('/api/auth/config'), () => HttpResponse.json({ demoMode: false })));
    renderApp('/register');
    expect(await screen.findByText(/reviews every institution/)).toBeInTheDocument();
    expect(screen.queryByText(/Demo Mode is on/)).not.toBeInTheDocument();
  });

  it('flags a demo record on the public verification page', async () => {
    mockRegistry([{ code: CODE, fileHash: `0x${'a'.repeat(64)}`, issuedAt: 1_780_000_000 }]);
    mockVerifyApi(CODE, `0x${'a'.repeat(64)}`, { demo: true, institutionStanding: 'DEMO' });
    renderApp(`/verify/${CODE}`, <VerifyPage />, '/verify/:code');
    expect(await screen.findByText('Demo record — not a genuine credential')).toBeInTheDocument();
    expect(screen.getByText(/Demo record: issued by an unverified sandbox/)).toBeInTheDocument();
    expect(screen.queryByText('Registered and not revoked')).not.toBeInTheDocument();
  });

  it('does not present a record as genuine when the API is unreachable', async () => {
    mockRegistry([{ code: CODE, fileHash: `0x${'a'.repeat(64)}`, issuedAt: 1_780_000_000 }]);
    server.use(
      http.get(API(`/api/public/verify/certificates/${CODE}`), () => HttpResponse.error()),
    );
    renderApp(`/verify/${CODE}`, <VerifyPage />, '/verify/:code');
    expect(
      await screen.findByText('Blockchain record found, authenticity not confirmed'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Registered and not revoked')).not.toBeInTheDocument();
    expect(screen.queryByText(/Demo record/)).not.toBeInTheDocument();
  });
});
