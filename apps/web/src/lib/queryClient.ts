import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { isApiError } from './api';
import { retryDelay, retryTransient } from './availability';
import { guardAccountData } from './sessionSync';

export const ME_KEY = ['auth', 'me'] as const;

/** Startup requests that must survive a waking server: retried with backoff, a bounded number of times. */
export const STARTUP_KEYS = [ME_KEY, ['auth', 'config'], ['wallet', 'config'], ['verify', 'meta']];

/** Any 401 means the session ended (expired, revoked, signed out elsewhere): drop cached identity. */
function handleUnauthenticated(error: unknown, client: () => QueryClient) {
  if (isApiError(error) && error.status === 401) {
    client().setQueryData(ME_KEY, null);
  }
}

export function createQueryClient() {
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError: (e) => handleUnauthenticated(e, () => client) }),
    mutationCache: new MutationCache({ onError: (e) => handleUnauthenticated(e, () => client) }),
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        refetchOnWindowFocus: false,
        retry: (failures, error) =>
          !(isApiError(error) && error.status >= 400 && error.status < 500) && failures < 2,
      },
      mutations: { retry: false },
    },
  });
  for (const queryKey of STARTUP_KEYS) {
    client.setQueryDefaults(queryKey, {
      retry: retryTransient,
      retryDelay,
      // Report "offline" as a failure instead of pausing silently
      networkMode: 'always',
      refetchOnReconnect: true,
    });
  }
  // Without this, every newly mounted `useAuth()` restarts a failed session check, and a page that
  // swaps to a spinner meanwhile mounts it again: an endless request loop.
  client.setQueryDefaults(ME_KEY, {
    ...client.getQueryDefaults(ME_KEY),
    retryOnMount: false,
    // Returning to a tab re-checks who is signed in
    refetchOnWindowFocus: 'always',
  });
  guardAccountData(client);
  return client;
}
