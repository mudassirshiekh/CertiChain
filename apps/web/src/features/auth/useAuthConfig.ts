import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { withDeadline } from '@/lib/availability';

/** Public server switches that change what sign-up will do (currently only Demo Mode). */
export function useAuthConfig() {
  return useQuery({
    queryKey: ['auth', 'config'],
    queryFn: ({ signal }) =>
      withDeadline(signal, (s) => api.get<{ demoMode: boolean }>('/api/auth/config', undefined, s)),
    staleTime: 5 * 60_000,
  });
}
