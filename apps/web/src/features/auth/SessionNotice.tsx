import { ServerNotice } from '@/components/server-status';
import { useRetryServer, useSessionStatus } from './session-status';

/** Public pages stay usable while the server wakes; this says why account features are not ready. */
export function SessionNotice() {
  const state = useSessionStatus();
  const retry = useRetryServer();
  return state ? <ServerNotice state={state} onRetry={() => void retry()} /> : null;
}
