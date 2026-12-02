import type { PublicInstitutionProfile } from '@certichain/shared';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { PublicProfilePanel } from '@/features/admin/PublicProfilePanel';
import { renderApp } from '@/test/render';
import { API, server } from '@/test/server';
import type { Institution } from '@/lib/types';
import { InstitutionProfilePage } from './InstitutionProfilePage';

const ADDR = '0x' + 'ab'.repeat(20);
const profile = (over: Partial<PublicInstitutionProfile> = {}): PublicInstitutionProfile => ({
  slug: 'alpha-university',
  name: 'Alpha University',
  hasLogo: false,
  description: 'A university.',
  website: 'https://alpha.edu',
  standing: 'VERIFIED',
  demo: false,
  records: { issued: 12, anchored: 11, active: 9, revoked: 2 },
  registry: {
    network: 'BNB Smart Chain Testnet',
    chainId: 97,
    address: '0x' + '51'.repeat(20),
    issuerId: '0x' + 'cd'.repeat(32),
    explorerUrl: null,
    suspendedOnChain: false,
  },
  wallets: [
    {
      address: ADDR,
      permissions: ['ISSUE'],
      confirmedAt: '2026-06-01T00:00:00.000Z',
      onChain: true,
      txHash: null,
      explorerUrl: null,
    },
  ],
  evidence: 'checked',
  ...over,
});
const serve = (p: PublicInstitutionProfile) =>
  server.use(
    http.get(API('/api/public/institutions/alpha-university'), () => HttpResponse.json(p)),
  );
const page = () =>
  renderApp('/institutions/alpha-university', <InstitutionProfilePage />, '/institutions/:slug');

describe('public institution profile', () => {
  it('shows identity, standing, database statistics apart from blockchain evidence, and wallets', async () => {
    serve(profile());
    page();
    expect(await screen.findByRole('heading', { name: 'Alpha University' })).toBeInTheDocument();
    expect(screen.getByText('Verified institution')).toBeInTheDocument();
    expect(screen.getByText(/Counted from CertiChain's database/)).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText(/BNB Smart Chain Testnet \(chain ID 97\)/)).toBeInTheDocument();
    expect(screen.getByText(/the registry shows this issuer as active/)).toBeInTheDocument();
    expect(screen.getByText('Confirmed by the registry')).toBeInTheDocument();
    // private details never appear
    expect(screen.queryByText(/@/)).not.toBeInTheDocument();
  });

  it('never claims what it could not confirm', async () => {
    serve(
      profile({
        evidence: 'unavailable',
        registry: { ...profile().registry!, suspendedOnChain: null },
        wallets: [{ ...profile().wallets[0]!, onChain: null }],
      }),
    );
    page();
    expect(await screen.findByText('Not confirmed')).toBeInTheDocument();
    expect(screen.getByText(/Not confirmed \(registry unreachable\)/)).toBeInTheDocument();
    expect(screen.queryByText('Confirmed by the registry')).not.toBeInTheDocument();
  });

  it.each([
    ['DEMO', { standing: 'DEMO' as const, demo: true }, /Demo institution/, 'Unverified demo'],
    ['SUSPENDED', { standing: 'SUSPENDED' as const }, null, 'Suspended'],
    ['PENDING', { standing: 'PENDING' as const }, null, 'Verification pending'],
  ])('labels a %s institution explicitly, never as verified', async (_n, over, alert, label) => {
    serve(profile(over));
    page();
    expect(await screen.findByText(label)).toBeInTheDocument();
    if (alert) expect(screen.getByRole('alert')).toHaveTextContent(alert);
    expect(screen.queryByText('Verified institution')).not.toBeInTheDocument();
  });

  it('shows a plain not-found state for an unpublished profile', async () => {
    server.use(
      http.get(API('/api/public/institutions/alpha-university'), () =>
        HttpResponse.json({ error: { code: 'NOT_FOUND', message: 'nope' } }, { status: 404 }),
      ),
    );
    page();
    expect(await screen.findByText('No public profile here')).toBeInTheDocument();
  });

  it('scoped search validates the ID, then says whether this institution issued it', async () => {
    serve(profile());
    server.use(
      http.get(API('/api/public/institutions/alpha-university/certificates'), ({ request }) => {
        const code = new URL(request.url).searchParams.get('code');
        return HttpResponse.json({ match: code === 'CC-AAAA-BBBB-CCCC-DDDD', code });
      }),
    );
    const { user } = page();
    const input = await screen.findByLabelText('Certificate ID');
    await user.type(input, 'nonsense');
    await user.click(screen.getByRole('button', { name: /Check/ }));
    expect(await screen.findByText(/not a valid certificate ID/)).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, 'CC-EEEE-FFFF-GGGG-HHHH');
    await user.click(screen.getByRole('button', { name: /Check/ }));
    expect(
      await screen.findByText(/No certificate with this ID was issued by Alpha/),
    ).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, 'cc-aaaa-bbbb-cccc-dddd');
    await user.click(screen.getByRole('button', { name: /Check/ }));
    const link = await screen.findByRole('link', { name: /Verify it on the blockchain/ });
    expect(link).toHaveAttribute('href', '/verify/CC-AAAA-BBBB-CCCC-DDDD');
  });
});

const inst = (over: Partial<Institution> = {}): Institution => ({
  id: 'i1',
  name: 'Alpha University',
  slug: 'alpha-university',
  contactEmail: 'registrar@alpha.edu',
  website: null,
  description: null,
  logoMimeType: null,
  publicProfileEnabled: false,
  publicProfileEnabledAt: null,
  status: 'APPROVED',
  statusReason: null,
  onchainIssuerId: '0x' + 'ab'.repeat(32),
  isDemo: false,
  onchainSuspended: false,
  approvedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

describe('public profile settings', () => {
  it('publishing needs an explicit confirmation of what becomes public', async () => {
    let body: unknown = null;
    server.use(
      http.patch(API('/api/institution'), async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(inst({ publicProfileEnabled: true }));
      }),
    );
    const { user } = renderApp(
      '/settings',
      <PublicProfilePanel institution={inst()} />,
      '/settings',
    );
    const publish = screen.getByRole('button', { name: 'Publish public profile' });
    expect(publish).toBeDisabled();
    expect(
      screen.getByText(/Contact email, staff names or emails, recipients/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox'));
    await user.click(publish);
    await waitFor(() =>
      expect(body).toEqual({ publicProfileEnabled: true, acknowledgePublic: true }),
    );
  });

  it('an institution that is not approved cannot publish', () => {
    renderApp(
      '/settings',
      <PublicProfilePanel institution={inst({ status: 'PENDING' })} />,
      '/settings',
    );
    expect(screen.getByRole('status')).toHaveTextContent(/after the platform approves/);
    expect(screen.getByRole('button', { name: 'Publish public profile' })).toBeDisabled();
    expect(screen.getByRole('checkbox')).toBeDisabled();
  });

  it('a published profile can be viewed and withdrawn; bad logos are refused locally', async () => {
    renderApp(
      '/settings',
      <PublicProfilePanel institution={inst({ publicProfileEnabled: true })} />,
      '/settings',
    );
    expect(screen.getByRole('link', { name: /View public profile/ })).toHaveAttribute(
      'href',
      '/institutions/alpha-university',
    );
    expect(screen.getByRole('button', { name: 'Unpublish' })).toBeInTheDocument();
    const file = new File(['x'], 'logo.gif', { type: 'image/gif' });
    fireEvent.change(screen.getByLabelText('Upload logo'), { target: { files: [file] } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/PNG or JPEG/);
  });
});
