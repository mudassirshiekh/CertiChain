import { screen, waitFor } from '@testing-library/react';
import { delay, http, HttpResponse } from 'msw';
import { toast } from 'sonner';
import { afterEach, describe, expect, it } from 'vitest';
import { renderApp } from '@/test/render';
import { API, apiError, meFixture, server } from '@/test/server';

/** Password workflow notifications and guards (the real browser flow is in e2e/password-workflow). */
// Sonner keeps its toasts in a module-level store: clear them so tests cannot see each otherâs
afterEach(() => toast.dismiss());

const walletConfig = { enabled: true, chains: [], defaultChainId: 31337 };
const list = (hasPassword: boolean) => ({
  wallets: [
    {
      id: 'w1',
      address: `0x${'ab'.repeat(20)}`,
      createdAt: '2026-11-01T00:00:00.000Z',
      lastUsedAt: null,
      currentSession: true,
    },
  ],
  hasPassword,
  maxWallets: 3,
  recentAuthUntil: '2099-01-01T00:00:00.000Z',
});

/** An account whose "has a password" state flips once the API has accepted the password. */
function account(hasPassword: boolean) {
  const state = { hasPassword, posts: 0 };
  server.use(
    http.get(API('/api/auth/me'), () =>
      HttpResponse.json({
        ...meFixture(),
        authMethods: { password: state.hasPassword, wallets: 1 },
      }),
    ),
    http.get(API('/api/auth/wallet/config'), () => HttpResponse.json(walletConfig)),
    http.get(API('/api/wallets'), () => HttpResponse.json(list(state.hasPassword))),
    http.get(API('/api/anchoring/jobs'), () => HttpResponse.json({ data: [] })),
  );
  return state;
}

const fillNew = async (user: ReturnType<typeof renderApp>['user'], value: string) => {
  await user.type(await screen.findByLabelText('New password', { exact: true }), value);
  await user.type(screen.getByLabelText(/^Confirm (new )?password$/), value);
};

describe('set password (MetaMask-only account)', () => {
  it('shows the account email and a success message even though the panel is replaced', async () => {
    const state = account(false);
    server.use(
      http.post(API('/api/auth/set-password'), () => {
        state.hasPassword = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = renderApp('/settings');
    expect(await screen.findByText(/You will sign in with/)).toHaveTextContent('alice@alpha.edu');
    await fillNew(user, 'A-long-enough-pass-1');
    await user.click(screen.getByRole('button', { name: 'Set password' }));
    expect(await screen.findByText('Password set successfully.')).toBeInTheDocument();
    // The panel became "Change password"; the message is still there
    expect(await screen.findByRole('button', { name: 'Change password' })).toBeInTheDocument();
    expect(screen.getByText('Password set successfully.')).toBeInTheDocument();
  }, 20_000);

  it('explains that MetaMask is needed when a fresh sign-in is required', async () => {
    account(false);
    server.use(
      http.post(API('/api/auth/set-password'), () =>
        apiError(403, 'RECENT_AUTH_REQUIRED', 'For your security, sign in again.'),
      ),
    );
    const { user } = renderApp('/settings');
    await fillNew(user, 'A-long-enough-pass-1');
    await user.click(screen.getByRole('button', { name: 'Set password' }));
    expect(
      (await screen.findAllByText(/sign in again with MetaMask/)).length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: 'Sign in again' })).toBeInTheDocument();
  });

  it('shows a meaningful error when saving fails, and never a success message', async () => {
    account(false);
    server.use(
      http.post(API('/api/auth/set-password'), () =>
        apiError(
          409,
          'PASSWORD_ALREADY_SET',
          'This account already has a password. Change it instead.',
        ),
      ),
    );
    const { user } = renderApp('/settings');
    await fillNew(user, 'A-long-enough-pass-1');
    await user.click(screen.getByRole('button', { name: 'Set password' }));
    expect(
      await screen.findByText(/Password not saved\. This account already has a password/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Password set successfully.')).not.toBeInTheDocument();
  });

  it('sends one request even when the button is clicked twice', async () => {
    const state = account(false);
    server.use(
      http.post(API('/api/auth/set-password'), async () => {
        state.posts++;
        await delay(150);
        state.hasPassword = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = renderApp('/settings');
    await fillNew(user, 'A-long-enough-pass-1');
    const button = screen.getByRole('button', { name: 'Set password' });
    await user.dblClick(button);
    await screen.findByText('Password set successfully.');
    expect(state.posts).toBe(1);
  });
});

describe('change password', () => {
  it('confirms success and reports failure with the reason', async () => {
    account(true);
    let ok = false;
    server.use(
      http.post(API('/api/auth/change-password'), () =>
        ok
          ? new HttpResponse(null, { status: 204 })
          : apiError(500, 'INTERNAL', 'Something went wrong on our side'),
      ),
    );
    const { user } = renderApp('/settings');
    await user.type(await screen.findByLabelText('Current password'), 'Old-password-1234');
    await user.type(screen.getByLabelText('New password', { exact: true }), 'New-password-5678');
    await user.type(screen.getByLabelText('Confirm new password'), 'New-password-5678');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText(/Password not changed\./)).toBeInTheDocument();
    ok = true;
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    await waitFor(() =>
      expect(screen.getByText('Password changed successfully.')).toBeInTheDocument(),
    );
  });
});

describe('wallet unlink safeguard', () => {
  it('cannot unlink the only way to sign in', async () => {
    account(false);
    renderApp('/settings');
    expect(await screen.findByRole('button', { name: 'Unlink' })).toBeDisabled();
    expect(screen.getByRole('note')).toHaveTextContent('only way to sign in');
  });
});
