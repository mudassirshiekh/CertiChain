import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/render';
import { API, apiError, meFixture, mockMe, server } from '@/test/server';

const emptyList = { data: [], page: 1, pageSize: 20, total: 0 };

describe('authentication', () => {
  it('sends signed-out users to sign in, then back to where they were going', async () => {
    mockMe(null);
    let loginBody: unknown;
    server.use(
      http.post(API('/api/auth/login'), async ({ request }) => {
        loginBody = await request.json();
        const me = meFixture();
        mockMe(me);
        return HttpResponse.json(me);
      }),
      http.get(API('/api/certificates'), () => HttpResponse.json(emptyList)),
      http.get(API('/api/templates'), () => HttpResponse.json({ data: [] })),
    );

    const { user, router } = renderApp('/certificates?status=ISSUED');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.search).toBe(
      `?next=${encodeURIComponent('/certificates?status=ISSUED')}`,
    );

    await user.type(screen.getByLabelText('Email'), 'alice@alpha.edu');
    await user.type(screen.getByLabelText('Password'), 'correct-horse-battery');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Certificates' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/certificates');
    expect(loginBody).toEqual({ email: 'alice@alpha.edu', password: 'correct-horse-battery' });
  });

  it('validates the form before calling the API and shows server errors', async () => {
    mockMe(null);
    let calls = 0;
    server.use(
      http.post(API('/api/auth/login'), () => {
        calls++;
        return apiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      }),
    );
    const { user } = renderApp('/login');
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(calls).toBe(0);

    await user.type(screen.getByLabelText('Email'), 'alice@alpha.edu');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    expect(calls).toBe(1);
  });

  it('maps registration validation errors from the API onto fields', async () => {
    mockMe(null);
    server.use(
      http.post(API('/api/auth/register'), () =>
        apiError(409, 'EMAIL_IN_USE', 'An account with this email already exists'),
      ),
    );
    const { user } = renderApp('/register');
    await user.type(await screen.findByLabelText('Institution name'), 'Northfield Institute');
    await user.type(screen.getByLabelText('Contact email'), 'registrar@nit.edu');
    await user.type(screen.getByLabelText('Full name'), 'Nora Admin');
    await user.type(screen.getByLabelText('Work email'), 'nora@nit.edu');
    await user.type(screen.getByLabelText('Password'), 'short');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Password must be at least 10 characters')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Password'));
    await user.type(screen.getByLabelText('Password'), 'a-strong-password');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'An account with this email already exists',
    );
  });
});

describe('role-aware UI', () => {
  it('hides admin navigation from issuers and blocks admin pages', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    renderApp('/team');
    expect(await screen.findByText('You don’t have access to this page')).toBeInTheDocument();
    const nav = screen.getAllByRole('navigation', { name: 'Main' })[0]!;
    expect(within(nav).queryByRole('link', { name: 'Team' })).not.toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Certificates' })).toBeInTheDocument();
  });

  it('platform admins land on institution review', async () => {
    mockMe(meFixture({ role: 'PLATFORM_ADMIN', institutionId: null }, null));
    server.use(http.get(API('/api/admin/institutions'), () => HttpResponse.json(emptyList)));
    const { router } = renderApp('/');
    // the landing page shows first; wait for the redirect before reading the page
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/institutions'));
    expect(await screen.findByRole('heading', { name: 'Institutions' })).toBeInTheDocument();
  });

  it('pending institutions see an approval banner and cannot start issuing', async () => {
    mockMe(meFixture({}, { status: 'PENDING', approvedAt: null }));
    server.use(http.get(API('/api/certificates'), () => HttpResponse.json(emptyList)));
    renderApp('/certificates');
    expect(await screen.findByText(/awaiting approval by CertiChain/)).toBeInTheDocument();
    await waitFor(() =>
      screen
        .getAllByRole('button', { name: /Issue certificate/ })
        .forEach((b) => expect(b).toBeDisabled()),
    );
  });
});
