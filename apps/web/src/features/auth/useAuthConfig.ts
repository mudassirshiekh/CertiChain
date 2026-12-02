import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** Public server switches that change what sign-up will do (currently only Demo Mode). */
export function useAuthConfig() {
  return useQuery({
    queryKey: ['auth', 'config'],
    queryFn: ({ signal }) => api.get<{ demoMode: boolean }>('/api/auth/config', undefined, signal),
    staleTime: 5 * 60_000,
    retry: false,
  });
}
