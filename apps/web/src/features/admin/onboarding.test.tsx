import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { shareText, type Shareable } from '@/features/share/lib';
import { TestNetworkNotice } from '@/features/verify/TestNetworkNotice';
import type { AdminInstitution } from '@/lib/types';
import { renderApp } from '@/test/render';
import { API, apiError, meFixture, mockMe, server } from '@/test/server';
import { InstitutionsPage } from './InstitutionsPage';
import { SettingsPage } from './SettingsPage';

const NOTE = 'Matched the accreditation register and replied from the official domain.';

function institution(overrides: Partial<AdminInstitution> = {}): AdminInstitution {
  return {
    ...meFixture().institution!,
    name: 'Gamma Academy',
    contactEmail: 'office@gamma.edu',
    website: 'https://gamma.edu',
    status: 'PENDING',
    approvedAt: null,
    _count: { users: 1, certificates: 0 },
    administrator: { name: 'Gail Admin', email: 'gail@gamma.edu', emailVerified: true },
    ...overrides,
  };
}

function listing(item: AdminInstitution) {
  mockMe(meFixture({ role: 'PLATFORM_ADMIN', institutionId: null }, null));
  server.use(
    http.get(API('/api/admin/institutions'), () =>
      HttpResponse.json({ data: [item], page: 1, pageSize: 20, total: 1 }),
    ),
  );
}

function capture(path: string, response: () => Response = () => HttpResponse.json({})) {
  const bodies: unknown[] = [];
  server.use(
    http.patch(API(path), async ({ request }) => {
      bodies.push(await request.json());
      return response();
    }),
  );
  return bodies;
}

async function openAction(name: string) {
  const app = renderApp('/admin/institutions', <InstitutionsPage />);
  await app.user.click(await screen.findByRole('button', { name: 'Actions for Gamma Academy' }));
  await app.user.click(await screen.findByRole('menuitem', { name }));
  return { ...app, dialog: await screen.findByRole('dialog') };
}

async function fillEvidence(app: Awaited<ReturnType<typeof openAction>>) {
  const d = within(app.dialog);
  await app.user.click(d.getByRole('combobox', { name: 'Verification method' }));
  await app.user.click(
    await screen.findByRole('option', { name: 'Accreditation or government register' }),
  );
  await app.user.type(d.getByRole('textbox', { name: 'What you checked' }), NOTE);
}

describe('platform admin: approving an institution', () => {
  it('shows what is being verified and sends the evidence with the reviewed identity', async () => {
    listing(institution());
    const bodies = capture('/api/admin/institutions/i1/status');
    const app = await openAction('Approve');
    const d = within(app.dialog);
    expect(d.getByText('office@gamma.edu')).toBeInTheDocument();
    expect(d.getByText(/gail@gamma\.edu/)).toBeInTheDocument();

    await app.user.click(d.getByRole('button', { name: 'Approve' }));
    expect(d.getByText('Choose how you verified the institution')).toBeInTheDocument();
    expect(d.getByText('Describe what you checked (20 to 1000 characters)')).toBeInTheDocument();
    expect(bodies).toHaveLength(0);

    await fillEvidence(app);
    await app.user.click(d.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      status: 'APPROVED',
      evidence: { method: 'ACCREDITATION_REGISTER', note: NOTE },
      reviewed: {
        name: 'Gamma Academy',
        contactEmail: 'office@gamma.edu',
        website: 'https://gamma.edu',
      },
    });
    expect(await screen.findByText('Gamma Academy: Approved')).toBeInTheDocument();
  });

  it('cannot approve while the administrator email is unverified', async () => {
    listing(
      institution({
        administrator: { name: 'Gail Admin', email: 'gail@gamma.edu', emailVerified: false },
      }),
    );
    const app = await openAction('Approve');
    expect(within(app.dialog).getByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(within(app.dialog).getByRole('alert')).toHaveTextContent('has not verified their email');
  });

  it('offers a fresh sign-in when the API asks for one', async () => {
    listing(institution());
    capture('/api/admin/institutions/i1/status', () =>
      apiError(403, 'RECENT_AUTH_REQUIRED', 'Sign in again'),
    );
    const app = await openAction('Approve');
    await fillEvidence(app);
    await app.user.click(within(app.dialog).getByRole('button', { name: 'Approve' }));
    expect(
      await within(app.dialog).findByRole('button', { name: 'Sign in again' }),
    ).toBeInTheDocument();
  });

  it('shows why an approval was refused', async () => {
    listing(institution());
    capture('/api/admin/institutions/i1/status', () =>
      apiError(409, 'INSTITUTION_NAME_TAKEN', 'An institution with this name is already verified'),
    );
    const app = await openAction('Approve');
    await fillEvidence(app);
    await app.user.click(within(app.dialog).getByRole('button', { name: 'Approve' }));
    expect(await within(app.dialog).findByText(/already verified/)).toBeInTheDocument();
  });

  it('reinstates a demo institution without asking for verification', async () => {
    listing(institution({ isDemo: true, status: 'SUSPENDED' }));
    const bodies = capture('/api/admin/institutions/i1/status');
    const app = renderApp('/admin/institutions', <InstitutionsPage />);
    await app.user.click(await screen.findByRole('button', { name: 'Actions for Gamma Academy' }));
    expect(
      screen.queryByRole('menuitem', { name: 'Change verified identity' }),
    ).not.toBeInTheDocument();
    await app.user.click(await screen.findByRole('menuitem', { name: 'Approve' }));
    const dialog = await screen.findByRole('alertdialog');
    await app.user.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(bodies).toEqual([{ status: 'APPROVED' }]));
  });

  it('changes a verified identity with evidence, sending only what changed', async () => {
    listing(institution({ status: 'APPROVED' }));
    const bodies = capture('/api/admin/institutions/i1/identity');
    const app = await openAction('Change verified identity');
    const d = within(app.dialog);
    expect(d.getByRole('button', { name: 'Apply change' })).toBeDisabled();
    const name = d.getByRole('textbox', { name: 'Name' });
    await app.user.clear(name);
    await app.user.type(name, 'Gamma University');
    await fillEvidence(app);
    await app.user.click(d.getByRole('button', { name: 'Apply change' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      name: 'Gamma University',
      evidence: { method: 'ACCREDITATION_REGISTER', note: NOTE },
    });
  });
});

describe('institution settings: verified identity', () => {
  const open = (overrides: Parameters<typeof meFixture>[1]) => {
    mockMe(meFixture({}, overrides));
    renderApp('/settings', <SettingsPage />);
  };
  const nameField = async () => (await screen.findAllByRole('textbox', { name: 'Name' }))[0]!;

  it.each(['APPROVED', 'SUSPENDED'] as const)(
    'locks name, email and website once reviewed (%s)',
    async (status) => {
      open({ status });
      expect(await nameField()).toBeDisabled();
      expect(screen.getByRole('textbox', { name: 'Contact email' })).toBeDisabled();
      expect(screen.getByRole('textbox', { name: /Website/ })).toBeDisabled();
      expect(screen.getByText(/were reviewed and are locked/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
    },
  );

  it.each([
    ['a pending institution', { status: 'PENDING' as const }],
    ['a demo institution', { isDemo: true }],
  ])('stays editable for %s', async (_label, overrides) => {
    open(overrides);
    expect(await nameField()).toBeEnabled();
    expect(screen.queryByText(/were reviewed and are locked/)).not.toBeInTheDocument();
  });
});

describe('test-network labelling', () => {
  it('labels test chains and says nothing about production chains', () => {
    const { rerender } = renderApp('/', <TestNetworkNotice chainId={97} />);
    expect(screen.getByRole('note')).toHaveTextContent('Test network: BNB Smart Chain Testnet.');
    expect(screen.getByRole('note')).toHaveTextContent('not a production credential');
    rerender(<TestNetworkNotice chainId={56} />);
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('says so in the share text', () => {
    const cert: Shareable = {
      code: 'CC-ABCD-EFGH-JKMN-PQRS',
      title: 'Course',
      institutionName: 'Alpha University',
      issueDate: '2026-06-30',
      expiryDate: null,
      state: 'active',
      demo: false,
      institutionVerified: true,
      verifyUrl: 'https://example.test/verify/x',
    };
    const options = { includeName: false, includeGrade: false, voice: 'student' as const };
    expect(shareText(cert, options)).not.toMatch(/test network/i);
    expect(shareText({ ...cert, testNetwork: 'BNB Smart Chain Testnet' }, options)).toContain(
      'Recorded on a test network: BNB Smart Chain Testnet.',
    );
  });
});
