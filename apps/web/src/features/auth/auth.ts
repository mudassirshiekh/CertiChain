import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, isApiError } from '@/lib/api';
import { withDeadline } from '@/lib/availability';
import { ME_KEY } from '@/lib/queryClient';
import { announceSessionChange, isSignOutPending, setSignOutPending } from '@/lib/sessionSync';
import type { Me } from '@/lib/types';

const SIGN_OUT_TIMEOUT_MS = 10_000;

/** Ends the server session; the pending mark stays until the server has confirmed. */
async function signOutOnServer(signal: AbortSignal) {
  setSignOutPending(true);
  await withDeadline(
    signal,
    (s) => api.post<void>('/api/auth/logout', undefined, s),
    SIGN_OUT_TIMEOUT_MS,
  );
  setSignOutPending(false);
}

/** Current session (null when signed out). */
export function useMe() {
  return useQuery({
    queryKey: ME_KEY,
    queryFn: async ({ signal }) => {
      // An unfinished sign-out is finished first: the old session must never reappear
      if (isSignOutPending()) {
        await signOutOnServer(signal).catch(() => undefined);
        return null;
      }
      try {
        return await withDeadline(signal, (s) => api.get<Me>('/api/auth/me', undefined, s));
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
      setSignOutPending(false);
      qc.clear();
      qc.setQueryData(ME_KEY, me);
      announceSessionChange();
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => signOutOnServer(new AbortController().signal),
    // Offline must still sign out here, not wait paused with the pages open
    networkMode: 'always',
    onSettled: () => {
      qc.clear();
      qc.setQueryData(ME_KEY, null);
      announceSessionChange();
    },
  });
}

/** Stores the session returned by register / accept-invitation. */
export function useSetSession() {
  const qc = useQueryClient();
  return (me: Me) => {
    setSignOutPending(false);
    qc.clear();
    qc.setQueryData(ME_KEY, me);
    announceSessionChange();
  };
}
