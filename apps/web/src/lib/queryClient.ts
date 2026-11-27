import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { isApiError } from './api';

export const ME_KEY = ['auth', 'me'] as const;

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
  return client;
}
