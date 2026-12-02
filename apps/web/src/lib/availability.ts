import { useEffect, useState } from 'react';
import { ApiError, isApiError } from './api';

/**
 * How the web app treats an API that is slow or unavailable (a sleeping host takes about a minute to
 * wake). Retries are bounded; after the last one the user gets a manual "Try again".
 */

/** `starting`: the server (or the proxy in front of it) is not ready. Invalid sign-in is neither. */
export type FailureKind = 'starting' | 'network' | 'server';

/** After this long without an answer, say what is happening. */
export const SLOW_AFTER_MS = 4_000;
/** One request attempt is abandoned after this long (a waking server answers well within it). */
export const ATTEMPT_TIMEOUT_MS = 75_000;
/** Retries after quick gateway or network failures: 2 + 4 + 8 + 16 + 30 seconds. */
export const MAX_RETRIES = 5;

const GATEWAY_STATUSES = [502, 503, 504];

/** Null means the API answered properly (4xx and the like): retrying would not change the answer. */
export function failureKind(error: unknown): FailureKind | null {
  // A "successful" response that is not JSON is a proxy or host placeholder page
  if (error instanceof SyntaxError) return 'starting';
  if (!isApiError(error)) return null;
  if (error.code === 'TIMEOUT' || GATEWAY_STATUSES.includes(error.status)) return 'starting';
  if (error.code === 'NETWORK_ERROR') return 'network';
  return error.status >= 500 ? 'server' : null;
}

export function retryTransient(failureCount: number, error: unknown) {
  const kind = failureKind(error);
  if (!kind) return false;
  // A timed-out attempt already waited a long time, and a crashing server rarely heals in seconds
  const slow = isApiError(error) && error.code === 'TIMEOUT';
  return failureCount < (slow || kind === 'server' ? 1 : MAX_RETRIES);
}

export const retryDelay = (attempt: number) => Math.min(2_000 * 2 ** attempt, 30_000);

/** Runs a request with a deadline, so no attempt can stay pending for ever. */
export async function withDeadline<T>(
  signal: AbortSignal,
  run: (signal: AbortSignal) => Promise<T>,
  ms = ATTEMPT_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  let expired = false;
  const timer = setTimeout(() => {
    expired = true;
    cancel();
  }, ms);
  try {
    return await run(controller.signal);
  } catch (err) {
    if (expired) throw new ApiError(0, 'TIMEOUT', 'The CertiChain server did not answer in time.');
    throw err;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}

/** True once `active` has lasted `SLOW_AFTER_MS`. */
export function useSlow(active: boolean, ms = SLOW_AFTER_MS) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setSlow(true), ms);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [active, ms]);
  return active && slow;
}
