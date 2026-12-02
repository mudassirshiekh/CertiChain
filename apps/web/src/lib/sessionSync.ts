import type { QueryClient } from '@tanstack/react-query';
import type { Me } from './types';

/**
 * Keeps one account's cached data away from the next. Everything cached belongs to whoever was
 * signed in when it was fetched, so it is dropped as soon as that identity changes or ends.
 */
const CHANGE_KEY = 'certichain-session-change';
const SIGN_OUT_KEY = 'certichain-signout-pending';

/** Public configuration that is the same for everyone (plus the session query itself). */
const SHARED_HASHES = ['["auth","me"]', '["auth","config"]', '["wallet","config"]'];

export const accountOf = (me: Me | null | undefined) =>
  me ? `${me.user.id}:${me.user.role}:${me.institution?.id ?? ''}` : null;

export function purgeAccountData(client: QueryClient) {
  client.removeQueries({ predicate: (q) => !SHARED_HASHES.includes(q.queryHash) });
  client.getMutationCache().clear();
}

/** Purges whenever the confirmed session stops being the account whose data is cached. */
export function guardAccountData(client: QueryClient) {
  let account: string | null = null;
  client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return;
    if (event.query.queryHash !== SHARED_HASHES[0]) return;
    const next = accountOf(event.query.state.data as Me | null);
    const previous = account;
    account = next;
    if (previous !== null && previous !== next) purgeAccountData(client);
  });
}

function store(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage can be blocked; other tabs then notice on their next request or focus
  }
}

/** Tells other tabs that someone signed in or out in this browser. */
export const announceSessionChange = () => store(CHANGE_KEY, `${Date.now()}:${Math.random()}`);

/** Set from the moment of signing out until the server has confirmed it. */
export const setSignOutPending = (pending: boolean) => store(SIGN_OUT_KEY, pending ? '1' : null);

export function isSignOutPending() {
  try {
    return localStorage.getItem(SIGN_OUT_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Another tab changed the session, or the browser restored this page from its back/forward cache:
 * forget who we thought this was (protected pages close at once) and ask the server again.
 */
export function listenForSessionChanges(client: QueryClient) {
  const recheck = () => {
    void client.resetQueries({ queryKey: ['auth', 'me'], exact: true });
    purgeAccountData(client);
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === CHANGE_KEY) recheck();
  };
  const onPageShow = (e: PageTransitionEvent) => {
    if (e.persisted) recheck();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener('pageshow', onPageShow);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('pageshow', onPageShow);
  };
}
