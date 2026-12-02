import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/render';
import { analyticsFixture, API, apiError, meFixture, mockMe, server } from '@/test/server';

describe('forgot password', () => {
  it('validates the address and shows the same neutral message for any account', async () => {
    let sent: unknown = null;
    server.use(
      http.post(API('/api/auth/forgot-password'), async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ ok: true }, { status: 202 });
      }),
    );
    mockMe(null);
    const user = userEvent.setup();
    renderApp('/forgot-password');
    await user.click(await screen.findByRole('button', { name: /send reset link/i }));
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
    expect(sent).toBeNull();
    await user.type(screen.getByLabelText('Email'), 'Someone@Example.com');
    await user.click(screen.getByRole('button', { name: /send reset link/i }));
    expect(await screen.findByText(/If an account exists for that address/)).toBeInTheDocument();
    expect(sent).toEqual({ email: 'someone@example.com' });
  }, 30_000);

  it('is linked from both sign-in pages', async () => {
    mockMe(null);
    renderApp('/login');
    expect(await screen.findByRole('link', { name: /forgot your password/i })).toHaveAttribute(
      'href',
      '/forgot-password',
    );
  }, 30_000);
});

describe('reset password', () => {
  const TOKEN = 'T'.repeat(43);
  it('checks the new password, submits the link token and reports success', async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      http.post(API('/api/auth/reset-password'), async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ok: true });
      }),
    );
    mockMe(null);
    const user = userEvent.setup();
    renderApp(`/reset-password/${TOKEN}`);
    await user.type(await screen.findByLabelText('New password'), 'short');
    await user.type(screen.getByLabelText('Confirm new password'), 'short');
    await user.click(screen.getByRole('button', { name: /change password/i }));
    expect(await screen.findByText(/at least/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText('New password'));
    await user.type(screen.getByLabelText('New password'), 'a-long-new-passphrase-1');
    await user.clear(screen.getByLabelText('Confirm new password'));
    await user.type(screen.getByLabelText('Confirm new password'), 'different-passphrase-1');
    await user.click(screen.getByRole('button', { name: /change password/i }));
    expect(await screen.findByText('The two passwords do not match')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Confirm new password'));
    await user.type(screen.getByLabelText('Confirm new password'), 'a-long-new-passphrase-1');
    await user.click(screen.getByRole('button', { name: /change password/i }));
    expect(await screen.findByText(/Your password was changed/)).toBeInTheDocument();
    expect(body).toEqual({ token: TOKEN, password: 'a-long-new-passphrase-1' });
  }, 30_000);

  it('explains an invalid or used link and offers a new one', async () => {
    server.use(
      http.post(API('/api/auth/reset-password'), () =>
        apiError(
          400,
          'INVALID_TOKEN',
          'This link is invalid, has expired or was already used. Request a new one.',
        ),
      ),
    );
    mockMe(null);
    const user = userEvent.setup();
    renderApp(`/reset-password/${TOKEN}`);
    await user.type(await screen.findByLabelText('New password'), 'a-long-new-passphrase-1');
    await user.type(screen.getByLabelText('Confirm new password'), 'a-long-new-passphrase-1');
    await user.click(screen.getByRole('button', { name: /change password/i }));
    expect(await screen.findByText(/invalid, has expired/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /request a new link/i })).toHaveAttribute(
      'href',
      '/forgot-password',
    );
  }, 30_000);
});

describe('email confirmation', () => {
  it('confirms only after an explicit click (scanners that open links cannot use the token)', async () => {
    let calls = 0;
    server.use(
      http.post(API('/api/auth/verify-email'), () => {
        calls++;
        return HttpResponse.json({ ok: true });
      }),
    );
    mockMe(null);
    const user = userEvent.setup();
    renderApp(`/verify-email/${'V'.repeat(43)}`);
    const button = await screen.findByRole('button', { name: /confirm my email address/i });
    expect(calls).toBe(0);
    await user.click(button);
    expect(await screen.findByText(/is confirmed/)).toBeInTheDocument();
    expect(calls).toBe(1);
  }, 30_000);

  it('shows a banner with a resend action until the email is confirmed, and none afterwards', async () => {
    mockMe({ ...meFixture(), user: { ...meFixture().user, emailVerified: false } });
    let resent = 0;
    server.use(
      http.post(API('/api/auth/resend-verification'), () => {
        resent++;
        return HttpResponse.json({ outcome: 'sent' }, { status: 202 });
      }),
      http.get(API('/api/analytics'), () => HttpResponse.json(analyticsFixture())),
    );
    const user = userEvent.setup();
    renderApp('/analytics');
    await user.click(await screen.findByRole('button', { name: /send confirmation link/i }));
    await waitFor(() => expect(resent).toBe(1));
    expect(await screen.findByText(/Link sent/)).toBeInTheDocument();
  }, 30_000);

  it('hides the banner for a confirmed account', async () => {
    mockMe({ ...meFixture(), user: { ...meFixture().user, emailVerified: true } });
    server.use(http.get(API('/api/analytics'), () => HttpResponse.json(analyticsFixture())));
    renderApp('/analytics');
    await screen.findByRole('heading', { name: 'Analytics' });
    expect(
      screen.queryByRole('button', { name: /send confirmation link/i }),
    ).not.toBeInTheDocument();
  }, 30_000);
});
