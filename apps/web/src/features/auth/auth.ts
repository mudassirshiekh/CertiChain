import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, isApiError } from '@/lib/api';
import { ME_KEY } from '@/lib/queryClient';
import type { Me } from '@/lib/types';

/** Current session (null when signed out). */
export function useMe() {
  return useQuery({
    queryKey: ME_KEY,
    queryFn: async ({ signal }) => {
      try {
        return await api.get<Me>('/api/auth/me', undefined, signal);
      } catch (err) {
        if (isApiError(err) && err.status === 401) return null;
        throw err;
      }
    },
    staleTime: 60_000,
  });
}

export function useAuth() {
  const query = useMe();
  const me = query.data ?? null;
  const role = me?.user.role ?? null;
  const institution = me?.institution ?? null;
  const isInstitutionUser = role === 'INSTITUTION_ADMIN' || role === 'ISSUER';
  return {
    ...query,
    me,
    user: me?.user ?? null,
    institution,
    role,
    isAdmin: role === 'INSTITUTION_ADMIN',
    isPlatformAdmin: role === 'PLATFORM_ADMIN',
    isInstitutionUser,
    /** Issuing, revoking and bulk upload require an approved institution. */
    isApproved: institution?.status === 'APPROVED',
  };
}

/** Where a signed-in user lands by default. */
export const homePathFor = (me: Me | null) =>
  me?.user.role === 'PLATFORM_ADMIN'
    ? '/admin/institutions'
    : me?.user.role === 'STUDENT'
      ? '/student'
      : '/dashboard';

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { email: string; password: string }) =>
      api.post<Me>('/api/auth/login', input),
    onSuccess: (me) => {
      qc.clear();
      qc.setQueryData(ME_KEY, me);
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<void>('/api/auth/logout'),
    onSettled: () => {
      qc.clear();
      qc.setQueryData(ME_KEY, null);
    },
  });
}

/** Stores the session returned by register / accept-invitation. */
export function useSetSession() {
  const qc = useQueryClient();
  return (me: Me) => {
    qc.clear();
    qc.setQueryData(ME_KEY, me);
  };
}
