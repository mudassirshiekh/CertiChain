import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/render';
import { API, apiError, meFixture, mockMe, server } from '@/test/server';
import { BadgeArt } from './BadgeArt';
import { iconColour } from './badgeStyle';

const design = { style: 'shield', icon: 'code', color: '#0f766e', imageUrl: null } as const;
const note =
  'This badge is an off-chain record kept by the issuing institution and is not itself anchored on a blockchain.';
const pub = (over: Record<string, unknown> = {}) => ({
  ...design,
  verifyId: 'BG-ABCD-EFGH-JKMN-PQRS',
  name: 'Cloud Security',
  description: 'Practical cloud security.',
  category: 'Technical',
  criteria: 'Pass the lab series.',
  state: 'active',
  stateReason: null,
  awardedAt: '2026-11-01T00:00:00.000Z',
  expiresAt: null,
  recipientLabel: 'Priya S.',
  institution: { name: 'Alpha University', slug: null, isDemo: false, verified: true },
  demo: false,
  linkedCertificate: null,
  badgeEvidence: { anchored: false, note },
  ...over,
});
const student = () =>
  meFixture(
    { id: 's1', name: 'Stella', email: 's@example.com', role: 'STUDENT', institutionId: null },
    null,
  );
const mine = (over: Record<string, unknown> = {}) => ({
  ...pub(),
  id: 'a1',
  shareConsent: false,
  canShare: false,
  ...over,
});

describe('badge artwork', () => {
  it('draws each style with the chosen colour and an icon that stays readable', () => {
    for (const style of ['shield', 'hexagon', 'circle', 'ribbon'] as const) {
      const svg = renderToStaticMarkup(
        createElement(BadgeArt, { design: { ...design, style }, title: 'x' }),
      );
      expect(svg).toContain('#0f766e');
      expect(svg).toContain('<svg');
    }
    expect(iconColour('#0f766e')).toBe('#0f766e');
    expect(iconColour('#ffe066')).toBe('#1e293b'); // too pale for white: darkened
    const withImage = renderToStaticMarkup(
      createElement(BadgeArt, { design, imageSrc: 'data:image/png;base64,AA==' }),
    );
    expect(withImage).toContain('<image');
  });
});

describe('public badge page', () => {
  it('shows the badge with masked holder and keeps badge and certificate evidence apart', async () => {
    server.use(
      http.get(API('/api/public/badges/BG-ABCD-EFGH-JKMN-PQRS'), () =>
        HttpResponse.json(
          pub({
            linkedCertificate: {
              code: 'CC-ABCD-EFGH-JKMN-PQRS',
              title: 'Applied Cryptography',
              status: 'ISSUED',
              expired: false,
              anchored: true,
              chainId: 11155111,
              contractAddress: null,
              txHash: null,
              blockNumber: null,
              anchoredAt: null,
            },
          }),
        ),
      ),
    );
    renderApp('/badges/BG-ABCD-EFGH-JKMN-PQRS');
    expect(await screen.findByRole('heading', { name: 'Cloud Security' })).toBeInTheDocument();
    expect(screen.getByText('Priya S.')).toBeInTheDocument();
    expect(screen.getByText(note)).toBeInTheDocument();
    expect(screen.getByText('Anchored on a blockchain by the issuer.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /verify the certificate itself/i })).toHaveAttribute(
      'href',
      '/verify/CC-ABCD-EFGH-JKMN-PQRS',
    );
    expect(screen.getByRole('button', { name: /download png/i })).toBeInTheDocument();
    expect(await screen.findByAltText(/QR code for BG-/)).toBeInTheDocument();
  }, 30_000);

  it('warns for demo, revoked and unlinked badges', async () => {
    server.use(
      http.get(API('/api/public/badges/BG-ABCD-EFGH-JKMN-PQRS'), () =>
        HttpResponse.json(
          pub({
            state: 'revoked',
            stateReason: 'Revoked by the issuing institution',
            demo: true,
            institution: { name: 'Demo U', slug: null, isDemo: true, verified: false },
          }),
        ),
      ),
    );
    renderApp('/badges/BG-ABCD-EFGH-JKMN-PQRS');
    expect(await screen.findByText(/Demo badge\./)).toBeInTheDocument();
    expect(screen.getByText(/This badge is revoked\./)).toBeInTheDocument();
    expect(screen.getByText(/no blockchain evidence for this badge/i)).toBeInTheDocument();
  });

  it('says plainly when the badge does not exist', async () => {
    server.use(
      http.get(API('/api/public/badges/BG-AAAA-AAAA-AAAA-AAAA'), () =>
        apiError(404, 'NOT_FOUND', 'No badge was found with this ID'),
      ),
    );
    renderApp('/badges/BG-AAAA-AAAA-AAAA-AAAA');
    expect(await screen.findByText('Badge not found')).toBeInTheDocument();
  });
});

describe('student badges', () => {
  it('never presents or promotes a badge of an unverified institution', async () => {
    const unverified = mine({
      shareConsent: true,
      canShare: false,
      institution: { name: 'Alpha University', slug: null, isDemo: false, verified: false },
    });
    mockMe(student());
    server.use(
      http.get(API('/api/student/badges'), () => HttpResponse.json({ data: [unverified] })),
    );
    renderApp('/student/badges');
    expect(
      await screen.findByText(/Only an active badge from a verified institution/),
    ).toBeInTheDocument();
    expect(screen.getByText('Issuer not verified')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Share on LinkedIn/ })).not.toBeInTheDocument();
  });

  it('lists badges, asks consent before sharing, and never offers promotion for demo or revoked badges', async () => {
    mockMe(student());
    let consent: boolean | null = null;
    let list = [
      mine(),
      mine({ id: 'a2', name: 'Demo skill', verifyId: 'BG-DEMO-DEMO-DEMO-DEMO', demo: true }),
      mine({
        id: 'a3',
        name: 'Old skill',
        state: 'revoked',
        stateReason: 'Revoked by the issuing institution',
      }),
    ];
    server.use(
      http.get(API('/api/student/badges'), () => HttpResponse.json({ data: list })),
      http.put(API('/api/student/badges/a1/share-consent'), async ({ request }) => {
        consent = ((await request.json()) as { consent: boolean }).consent;
        list = [mine({ shareConsent: consent, canShare: consent }), ...list.slice(1)];
        return HttpResponse.json(list[0]);
      }),
    );
    const user = userEvent.setup();
    renderApp('/student/badges');
    expect(await screen.findByRole('heading', { name: 'Cloud Security' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /share on linkedin/i })).not.toBeInTheDocument();
    // Only the active, non-demo badge has a consent control
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    expect(screen.getByText(/cannot be promoted/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Only an active badge from a verified institution/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox'));
    await waitFor(() => expect(consent).toBe(true));
    const link = await screen.findByRole('link', { name: /share on linkedin/i });
    expect(link.getAttribute('href')).toContain('linkedin.com/sharing/share-offsite/?url=');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
  }, 30_000);

  it('shows an empty state', async () => {
    mockMe(student());
    server.use(http.get(API('/api/student/badges'), () => HttpResponse.json({ data: [] })));
    renderApp('/student/badges');
    expect(await screen.findByText('No badges yet')).toBeInTheDocument();
  });
});

describe('badge management', () => {
  const def = (over: Record<string, unknown> = {}) => ({
    ...design,
    id: 'b1',
    name: 'Cloud Security',
    description: 'Practical cloud security.',
    category: 'Technical',
    criteria: 'Pass the lab series.',
    imageAssetId: null,
    validityDays: null,
    status: 'ACTIVE',
    awardCount: 2,
    createdAt: '2026-11-01T00:00:00.000Z',
    ...over,
  });

  it('lets an admin create a badge with a live preview and validates expiry', async () => {
    mockMe(meFixture());
    let list = [def()];
    let sent: Record<string, unknown> | null = null;
    server.use(
      http.get(API('/api/badges'), () => HttpResponse.json({ data: list })),
      http.post(API('/api/badges'), async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        list = [...list, def({ id: 'b2', name: 'Leadership' })];
        return HttpResponse.json(list[1], { status: 201 });
      }),
    );
    const user = userEvent.setup();
    renderApp('/badges');
    expect(await screen.findByText('Cloud Security')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /new badge/i }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Name'), 'Leadership');
    await user.type(within(dialog).getByLabelText('Description'), 'Leads teams well in projects.');
    await user.type(
      within(dialog).getByLabelText(/Criteria/),
      'Lead a team project to completion.',
    );
    await user.type(within(dialog).getByLabelText(/Valid for/), '0');
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/whole number from 1/);
    expect(within(dialog).getByRole('button', { name: 'Create badge' })).toBeDisabled();
    await user.clear(within(dialog).getByLabelText(/Valid for/));
    await user.click(within(dialog).getByRole('button', { name: 'Hexagon' }));
    await user.click(within(dialog).getByRole('button', { name: 'Create badge' }));
    await waitFor(() =>
      expect(sent).toMatchObject({
        name: 'Leadership',
        style: 'hexagon',
        validityDays: null,
        imageAssetId: null,
      }),
    );
    expect(await screen.findByText('Leadership')).toBeInTheDocument();
  }, 30_000);

  it('hides management actions from an issuer and shows the empty state', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    server.use(http.get(API('/api/badges'), () => HttpResponse.json({ data: [] })));
    renderApp('/badges');
    expect(await screen.findByText('No badges yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /new badge/i })).not.toBeInTheDocument();
  });

  it('awards explicitly to selected recipients and can revoke with a reason', async () => {
    mockMe(meFixture());
    let awardBody: Record<string, unknown> | null = null;
    let revoked: Record<string, unknown> | null = null;
    server.use(
      http.get(API('/api/badges'), () => HttpResponse.json({ data: [def()] })),
      http.get(API('/api/recipients'), () =>
        HttpResponse.json({
          data: [
            {
              id: 'r1',
              fullName: 'Priya Sharma',
              email: 'p@example.com',
              externalRef: null,
              createdAt: '',
              updatedAt: '',
            },
          ],
          page: 1,
          pageSize: 20,
          total: 1,
        }),
      ),
      http.get(API('/api/certificates'), () =>
        HttpResponse.json({ data: [], page: 1, pageSize: 50, total: 0 }),
      ),
      http.post(API('/api/badges/b1/awards'), async ({ request }) => {
        awardBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ awarded: [{}], skipped: [] }, { status: 201 });
      }),
      http.get(API('/api/badges/b1/awards'), () =>
        HttpResponse.json({
          data: [
            {
              id: 'w1',
              verifyId: 'BG-ABCD-EFGH-JKMN-PQRS',
              recipientId: 'r1',
              recipientName: 'Priya Sharma',
              recipientEmail: 'p@example.com',
              certificateId: null,
              certificateCode: null,
              state: 'active',
              awardedAt: '2026-11-01T00:00:00.000Z',
              expiresAt: null,
              revokedAt: null,
              revocationReason: null,
            },
          ],
        }),
      ),
      http.post(API('/api/badges/awards/w1/revoke'), async ({ request }) => {
        revoked = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({});
      }),
    );
    const user = userEvent.setup();
    renderApp('/badges');
    await screen.findByText('Cloud Security');
    await user.click(screen.getByRole('button', { name: /^award$/i }));
    const dialog = await screen.findByRole('dialog');
    const award = within(dialog).getByRole('button', { name: /award badge/i });
    expect(award).toBeDisabled();
    await user.click(await within(dialog).findByRole('checkbox'));
    await user.click(award);
    await waitFor(() => expect(awardBody).toEqual({ recipientIds: ['r1'] }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Awards' }));
    const list = await screen.findByRole('dialog');
    await user.click(await within(list).findByRole('button', { name: 'Revoke' }));
    const confirm = within(list).getByRole('button', { name: /confirm revoke/i });
    expect(confirm).toBeDisabled();
    await user.type(within(list).getByLabelText('Reason for revoking'), 'Plagiarism');
    await user.click(confirm);
    await waitFor(() => expect(revoked).toEqual({ reason: 'Plagiarism' }));
  }, 30_000);
});
