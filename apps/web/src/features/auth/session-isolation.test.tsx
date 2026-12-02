import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ThemeProvider } from '@/features/theme/theme';
import { api } from '@/lib/api';
import { createQueryClient, ME_KEY, STARTUP_KEYS } from '@/lib/queryClient';
import { isSignOutPending, listenForSessionChanges, setSignOutPending } from '@/lib/sessionSync';
import { routes } from '@/router';
import { API, apiError, certificateFixture, meFixture, server } from '@/test/server';

/** Cached protected pages must not outlive the session they were fetched for. */
const bob = () =>
  meFixture(
    { id: 'u2', name: 'Bob Admin', email: 'bob@beta.edu', institutionId: 'i2' },
    { id: 'i2', name: 'Beta College' },
  );

let stop: (() => void) | null = null;
afterEach(() => {
  stop?.();
  stop = null;
  setSignOutPending(false);
});

/** `answer` decides every session check from now on. */
function session(answer: () => Response | Promise<Response>) {
  const calls = { count: 0 };
  server.use(
    http.get(API('/api/auth/me'), () => {
      calls.count++;
      return answer();
    }),
  );
  return calls;
}

function certificates(recipientName: string, wait: Promise<void> = Promise.resolve()) {
  server.use(
    http.get(API('/api/certificates'), async () => {
      await wait;
      return HttpResponse.json({
        data: [certificateFixture({ recipientName })],
        page: 1,
        pageSize: 20,
        total: 1,
      });
    }),
  );
}

function start(path = '/certificates') {
  server.use(
    http.get(API('/api/auth/config'), () => HttpResponse.json({ demoMode: false })),
    http.get(API('/api/auth/wallet/config'), () =>
      HttpResponse.json({ chainIds: [31337], defaultChainId: 31337 }),
    ),
    http.get(API('/api/templates'), () => HttpResponse.json({ data: [] })),
    http.get(API('/api/wallet-jobs'), () => HttpResponse.json({ data: [] })),
    http.get(API('/api/anchoring/wallet-jobs'), () => HttpResponse.json({ data: [] })),
  );
  const client = createQueryClient();
  for (const key of STARTUP_KEYS) {
    client.setQueryDefaults(key, { ...client.getQueryDefaults(key), retryDelay: 1 });
  }
  stop = listenForSessionChanges(client);
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const utils = render(
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
  const cached = () =>
    JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .filter((q) => q.queryKey[0] !== 'auth')
        .map((q) => q.state.data ?? null),
    );
  return { ...utils, router, client, cached, user: userEvent.setup() };
}

const otherTabChangedSession = () =>
  window.dispatchEvent(new StorageEvent('storage', { key: 'certichain-session-change' }));
const recheck = (client: ReturnType<typeof createQueryClient>) =>
  void client.refetchQueries({ queryKey: ME_KEY });

async function signedInAsAlice() {
  session(() => HttpResponse.json(meFixture()));
  certificates('Alice Private Recipient');
  const app = start();
  expect(await screen.findAllByText('Alice Private Recipient')).not.toHaveLength(0);
  return app;
}
const aliceShown = () => screen.queryAllByText('Alice Private Recipient').length > 0;

describe('cached protected content', () => {
  it('closes when the session can no longer be confirmed, and returns once it is', async () => {
    const app = await signedInAsAlice();
    session(() => new HttpResponse('Bad gateway', { status: 502 }));
    recheck(app.client);
    expect(
      await screen.findByRole('heading', { name: 'The server isn’t responding yet' }),
    ).toBeInTheDocument();
    expect(aliceShown()).toBe(false);
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();

    session(() => HttpResponse.json(meFixture()));
    await app.user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findAllByText('Alice Private Recipient')).not.toHaveLength(0);
  });

  it('is dropped when the session is found to have been invalidated', async () => {
    const app = await signedInAsAlice();
    session(() => apiError(401, 'UNAUTHENTICATED', 'Authentication required'));
    recheck(app.client);
    await waitFor(() => expect(app.router.state.location.pathname).toBe('/login'));
    expect(aliceShown()).toBe(false);
    expect(app.cached()).not.toContain('Alice Private');
  });

  it('is dropped when any request is refused as unauthenticated', async () => {
    const app = await signedInAsAlice();
    server.use(
      http.get(API('/api/probe'), () => apiError(401, 'UNAUTHENTICATED', 'Session ended')),
    );
    await app.client
      .fetchQuery({ queryKey: ['probe'], queryFn: () => api.get('/api/probe'), retry: false })
      .catch(() => undefined);
    await waitFor(() => expect(app.router.state.location.pathname).toBe('/login'));
    expect(app.cached()).not.toContain('Alice Private');
  });

  it('never carries over to another account', async () => {
    const app = await signedInAsAlice();
    let release = () => {};
    certificates('Bob Own Recipient', new Promise<void>((resolve) => (release = resolve)));
    session(() => HttpResponse.json(bob()));
    recheck(app.client);
    await waitFor(() => expect(aliceShown()).toBe(false));
    // Bob's list is still loading: nothing of Alice's fills the gap
    expect(app.cached()).not.toContain('Alice Private');
    release();
    expect(await screen.findAllByText('Bob Own Recipient')).not.toHaveLength(0);
    expect(aliceShown()).toBe(false);
  });

  it('closes at once when another tab changes the session', async () => {
    const app = await signedInAsAlice();
    session(async () => {
      await delay(300);
      return apiError(401, 'UNAUTHENTICATED', 'Authentication required');
    });
    otherTabChangedSession();
    await waitFor(() => expect(aliceShown()).toBe(false), { timeout: 200 });
    expect(app.cached()).not.toContain('Alice Private');
    await waitFor(() => expect(app.router.state.location.pathname).toBe('/login'));
  });
});

describe('a sign-out the server has not confirmed', () => {
  it('stays signed out after a reload and is completed when the server answers', async () => {
    let working = false;
    let logouts = 0;
    server.use(
      http.post(API('/api/auth/logout'), () => {
        logouts++;
        return working
          ? new HttpResponse(null, { status: 204 })
          : new HttpResponse('Bad gateway', { status: 502 });
      }),
    );
    const checks = session(() => HttpResponse.json(meFixture()));
    certificates('Alice Private Recipient');

    // As left behind by a sign-out that never reached the server
    setSignOutPending(true);
    const first = start();
    await waitFor(() => expect(first.router.state.location.pathname).toBe('/login'));
    expect(logouts).toBeGreaterThan(0);
    expect(checks.count).toBe(0); // the old session is never even asked for
    expect(aliceShown()).toBe(false);
    expect(isSignOutPending()).toBe(true);
    first.unmount();
    stop?.();

    working = true;
    const second = start();
    await waitFor(() => expect(second.router.state.location.pathname).toBe('/login'));
    await waitFor(() => expect(isSignOutPending()).toBe(false));
    expect(aliceShown()).toBe(false);
  });

  it('is recorded when signing out fails, and nothing stays on screen', async () => {
    const app = await signedInAsAlice();
    server.use(http.post(API('/api/auth/logout'), () => HttpResponse.error()));
    await app.user.click(screen.getByRole('button', { name: /Alice Admin/ }));
    await app.user.click(await screen.findByRole('menuitem', { name: /Sign out/ }));
    await waitFor(() => expect(app.router.state.location.pathname).toBe('/login'));
    expect(isSignOutPending()).toBe(true);
    await waitFor(() => expect(aliceShown()).toBe(false));
    expect(app.cached()).not.toContain('Alice Private');
  });
});
