import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { ServerState } from '@/components/server-status';
import { errorMessage } from '@/lib/api';
import { failureKind, MAX_RETRIES, useSlow, type FailureKind } from '@/lib/availability';
import { ME_KEY } from '@/lib/queryClient';
import { useMe } from './auth';

const GAVE_UP: Record<FailureKind, [title: string, message: string]> = {
  starting: [
    'The server isn’t responding yet',
    'It may still be starting after a quiet period. Try again in a moment.',
  ],
  network: ['Can’t reach CertiChain', 'Check your internet connection, then try again.'],
  server: ['The server reported a problem', 'This is on our side. Please try again shortly.'],
};

const RETRYING: Record<FailureKind, [title: string, message: string]> = {
  starting: ['The CertiChain server is starting', 'It isn’t ready yet.'],
  network: ['Can’t reach CertiChain', 'Check your internet connection.'],
  server: ['The server reported a problem', 'This is on our side.'],
};

/**
 * What to tell the user while the server has not yet said who they are, or null when there is nothing
 * to say. Being signed out (or entering a wrong password) is an answer, not a server problem.
 */
export function useSessionStatus(): ServerState | null {
  const query = useMe();
  // Unknown, or a signed-in session that can no longer be confirmed
  const unresolved =
    query.data === undefined || (query.data !== null && (query.isError || query.failureCount >= 2));
  const slow = useSlow(query.data === undefined && query.isFetching);

  if (query.isError) {
    const kind = failureKind(query.error);
    if (!kind) {
      return unresolved
        ? {
            waiting: false,
            kind: 'server',
            title: 'Could not check your session',
            message: errorMessage(query.error),
          }
        : null;
    }
    if (!unresolved) return null;
    const [title, message] = GAVE_UP[kind];
    return { waiting: false, kind, title, message };
  }
  if (!unresolved || !query.isFetching) return null;
  const kind = failureKind(query.failureReason);
  if (kind) {
    const [title, message] = RETRYING[kind];
    const attempt = Math.min(query.failureCount + 1, MAX_RETRIES + 1);
    return {
      waiting: true,
      kind,
      title,
      message: `${message} Trying again automatically (attempt ${attempt}).`,
    };
  }
  return slow
    ? {
        waiting: true,
        kind: 'starting',
        title: 'Starting the CertiChain server…',
        message: 'After a quiet period the first request can take up to a minute.',
      }
    : null;
}

/**
 * Manual retry: abandons the current attempt (if any), starts one fresh session check and reloads
 * whatever else failed to load. There is never more than one session request in flight.
 */
export function useRetryServer() {
  const qc = useQueryClient();
  return useCallback(async () => {
    // With a cached session, cancelling would restore the unconfirmed "signed in" state
    if (qc.getQueryData(ME_KEY) === undefined) {
      await qc.cancelQueries({ queryKey: ME_KEY, exact: true });
    }
    await qc.refetchQueries(
      {
        type: 'active',
        predicate: (q) => q.state.status === 'error' || q.queryHash === JSON.stringify(ME_KEY),
      },
      { cancelRefetch: false },
    );
  }, [qc]);
}
