import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ThemeProvider } from '@/features/theme/theme';
import { ApiError } from '@/lib/api';
import {
  failureKind,
  MAX_RETRIES,
  retryDelay,
  retryTransient,
  withDeadline,
} from '@/lib/availability';
import { isChunkError, reloadOnce } from '@/lib/chunkErrors';
import { createQueryClient, STARTUP_KEYS } from '@/lib/queryClient';
import { routes } from '@/router';
import { mockRegistry } from '@/test/chain-mock';
import { API, apiError, meFixture, server } from '@/test/server';

/** A slow, sleeping or broken API. The app's real retry policy runs; only the pauses are shortened. */
function start(path: string) {
  const client = createQueryClient();
  for (const key of STARTUP_KEYS) {
    client.setQueryDefaults(key, { ...client.getQueryDefaults(key), retryDelay: 1 });
  }
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return { router, client, user: userEvent.setup() };
}

const emptyList = { data: [], page: 1, pageSize: 20, total: 0 };
const pause = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
const walletConfig = http.get(API('/api/auth/wallet/config'), () =>
  HttpResponse.json({ chainIds: [31337], defaultChainId: 31337 }),
);

/** Answers `/api/auth/me` with `answer` and counts the requests. */
function session(answer: () => Response | Promise<Response>) {
  const calls = { count: 0 };
  server.use(
    walletConfig,
    http.get(API('/api/auth/config'), () => HttpResponse.json({ demoMode: false })),
    http.get(API('/api/auth/me'), () => {
      calls.count++;
      return answer();
    }),
  );
  return calls;
}
const never = async () => {
  await delay('infinite');
  return new Response();
};
const gateway = () => new HttpResponse('Bad gateway', { status: 502 });
const signedOut = () => apiError(401, 'UNAUTHENTICATED', 'Authentication required');

afterEach(() => vi.unstubAllEnvs());

describe('public pages do not wait for the session', () => {
  it.each([
    ['/', () => screen.findByRole('link', { name: 'CertiChain home' })],
    ['/login', () => screen.findByLabelText('Password')],
    ['/register', () => screen.findByLabelText('Institution name')],
    ['/student/login', () => screen.findByLabelText('Password')],
    ['/student/register', () => screen.findByLabelText('Full name')],
    ['/verify', () => screen.findByRole('heading', { name: 'Verify a certificate' })],
  ])('renders %s while the server has not answered, asking it only once', async (path, find) => {
    const calls = session(never);
    start(path);
    expect(await find()).toBeInTheDocument();
    await pause();
    // header, page guard and status notice share one request
    expect(calls.count).toBe(1);
  });

  it('explains a slow start after a few seconds', async () => {
    session(never);
    start('/login');
    expect(
      await screen.findByText('Starting the CertiChain server…', {}, { timeout: 7000 }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  }, 15_000);

  it('moves a signed-in visitor home once the late answer arrives', async () => {
    session(async () => {
      await delay(100);
      return HttpResponse.json(meFixture({ role: 'STUDENT' }, null));
    });
    server.use(
      http.get(API('/api/student/certificates'), () => HttpResponse.json(emptyList)),
      http.get(API('/api/student/badges'), () => HttpResponse.json({ data: [] })),
    );
    const { router } = start('/login');
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe('/student'));
  });
});

describe('an unavailable API', () => {
  it.each(['/', '/login'])(
    'shows %s and stops after a bounded number of attempts',
    async (path) => {
      const calls = session(gateway);
      const { user } = start(path);
      expect(await screen.findByText('The server isn’t responding yet')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'CertiChain home' })).toBeInTheDocument();
      expect(calls.count).toBe(MAX_RETRIES + 1);
      await pause(400);
      expect(calls.count).toBe(MAX_RETRIES + 1);

      // manual retry: one new bounded round, then recovery
      session(signedOut);
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() =>
        expect(screen.queryByRole('status', { name: 'Server status' })).not.toBeInTheDocument(),
      );
    },
  );

  it('names a network failure as such', async () => {
    const calls = session(() => HttpResponse.error());
    start('/login');
    expect(await screen.findByText('Can’t reach CertiChain')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByText(/Check your internet connection, then/)).toBeVisible(),
    );
    expect(calls.count).toBe(MAX_RETRIES + 1);
  });

  it('treats being signed out as an answer, not an outage', async () => {
    const calls = session(signedOut);
    start('/login');
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    await pause();
    expect(calls.count).toBe(1);
    expect(screen.queryByRole('status', { name: 'Server status' })).not.toBeInTheDocument();
  });

  it('does not blame the password when the server is unavailable', async () => {
    session(signedOut);
    server.use(http.post(API('/api/auth/login'), gateway));
    const { user } = start('/login');
    await user.type(await screen.findByLabelText('Email'), 'alice@alpha.edu');
    await user.type(screen.getByLabelText('Password'), 'correct-horse-battery');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /starting or temporarily unavailable/,
    );
    expect(screen.queryByText(/Use your account email/)).not.toBeInTheDocument();
  });
});

describe('protected pages stay closed', () => {
  function protectedData() {
    const calls = { count: 0 };
    server.use(
      http.get(API('/api/certificates'), () => {
        calls.count++;
        return HttpResponse.json(emptyList);
      }),
      http.get(API('/api/templates'), () => HttpResponse.json({ data: [] })),
      http.get(API('/api/wallet-jobs'), () => HttpResponse.json({ data: [] })),
      http.get(API('/api/anchoring/wallet-jobs'), () => HttpResponse.json({ data: [] })),
    );
    return calls;
  }

  it('renders nothing protected while the session is unknown', async () => {
    session(never);
    const data = protectedData();
    const { router } = start('/certificates');
    expect(await screen.findByRole('status', { name: 'Loading' })).toBeInTheDocument();
    await pause();
    expect(screen.queryByRole('heading', { name: 'Certificates' })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/certificates');
    expect(data.count).toBe(0);
  });

  it('shows a recovery screen, not an endless spinner, and opens only after authorisation', async () => {
    const calls = session(gateway);
    const data = protectedData();
    const { user } = start('/certificates');
    expect(
      await screen.findByRole('heading', { name: 'The server isn’t responding yet' }),
    ).toBeInTheDocument();
    await pause(300);
    expect(calls.count).toBe(MAX_RETRIES + 1);
    expect(data.count).toBe(0);

    session(() => HttpResponse.json(meFixture()));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Certificates' })).toBeInTheDocument();
  });

  it('sends a signed-out visitor to sign in', async () => {
    session(signedOut);
    const data = protectedData();
    const { router } = start('/certificates');
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(data.count).toBe(0);
  });

  it('keeps a sign-in made while the first session check was still pending', async () => {
    session(never);
    protectedData();
    server.use(http.post(API('/api/auth/login'), () => HttpResponse.json(meFixture())));
    const { user, router } = start('/login?next=%2Fcertificates');
    await user.type(await screen.findByLabelText('Email'), 'alice@alpha.edu');
    await user.type(screen.getByLabelText('Password'), 'correct-horse-battery');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Certificates' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/certificates');
  });
});

describe('verification while the server is unavailable', () => {
  const CODE = 'CC-ABCD-EFGH-JKMN-PQRS';
  const SANDBOX = {
    chainId: 97,
    rpcUrl: 'http://sandbox-rpc.test/',
    registryAddress: `0x${'9'.repeat(40)}`,
  };

  it('gives up after bounded retries, keeps the sandbox warning, and recovers', async () => {
    vi.stubEnv('VITE_EXTRA_REGISTRIES', JSON.stringify([SANDBOX]));
    session(signedOut);
    mockRegistry([]);
    mockRegistry([{ code: CODE, fileHash: `0x${'cd'.repeat(32)}`, issuedAt: 1_780_000_000 }], {
      rpc: SANDBOX.rpcUrl,
    });
    let calls = 0;
    server.use(
      http.get(API(`/api/public/verify/certificates/${CODE}`), () => {
        calls++;
        return gateway();
      }),
    );
    const { user } = start(`/verify/${CODE}`);
    expect(
      await screen.findByText('Blockchain record found, authenticity not confirmed'),
    ).toBeInTheDocument();
    expect(screen.getByText(/Demo warning/)).toBeInTheDocument();
    expect(screen.queryByText('Registered and not revoked')).not.toBeInTheDocument();
    await pause(400);
    expect(calls).toBe(MAX_RETRIES + 1);

    server.use(
      http.get(API(`/api/public/verify/certificates/${CODE}`), () =>
        HttpResponse.json({
          certificate: {
            code: CODE,
            status: 'VALID',
            demo: true,
            institutionStanding: 'DEMO',
            registry: { chainId: 97, address: SANDBOX.registryAddress },
          },
        }),
      ),
      http.get(API(`/api/public/verify/certificates/${CODE}/analysis`), () =>
        apiError(404, 'NOT_FOUND', 'No analysis'),
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Demo record — not a genuine credential')).toBeInTheDocument();
    expect(screen.getByText(/Demo record: issued by/)).toBeInTheDocument();
  });

  it('does not call a record unregistered while the server cannot say where it is', async () => {
    session(signedOut);
    mockRegistry([]);
    server.use(http.get(API(`/api/public/verify/certificates/${CODE}`), gateway));
    start(`/verify/${CODE}`);
    expect(await screen.findByText('Could not confirm this ID yet')).toBeInTheDocument();
    expect(screen.queryByText('No blockchain record for this ID')).not.toBeInTheDocument();
  });
});

describe('retry policy and chunk recovery', () => {
  it('classifies failures and bounds every retry', async () => {
    const gatewayError = new ApiError(502, 'HTTP_502', 'x');
    expect(failureKind(gatewayError)).toBe('starting');
    expect(failureKind(new ApiError(0, 'NETWORK_ERROR', 'x'))).toBe('network');
    expect(failureKind(new ApiError(500, 'INTERNAL', 'x'))).toBe('server');
    expect(failureKind(new ApiError(401, 'INVALID_CREDENTIALS', 'x'))).toBeNull();
    expect(retryTransient(MAX_RETRIES - 1, gatewayError)).toBe(true);
    expect(retryTransient(MAX_RETRIES, gatewayError)).toBe(false);
    expect(retryTransient(1, new ApiError(0, 'TIMEOUT', 'x'))).toBe(false);
    expect(retryTransient(0, new ApiError(401, 'X', 'x'))).toBe(false);
    expect([0, 1, 2, 3, 4, 9].map(retryDelay)).toEqual([2000, 4000, 8000, 16000, 30000, 30000]);
    await expect(
      withDeadline(
        new AbortController().signal,
        (signal) =>
          new Promise((_, reject) =>
            signal.addEventListener('abort', () => reject(new Error('aborted'))),
          ),
        10,
      ),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });
  });

  it('reloads once for a missing code file, never in a loop', () => {
    sessionStorage.clear();
    const reload = vi.fn();
    expect(isChunkError(new TypeError('Failed to fetch dynamically imported module: /a.js'))).toBe(
      true,
    );
    expect(isChunkError(new Error('boom'))).toBe(false);
    expect(reloadOnce(reload)).toBe(true);
    expect(reloadOnce(reload)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
