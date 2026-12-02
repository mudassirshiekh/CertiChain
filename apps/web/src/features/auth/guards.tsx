import { ShieldX } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { FullPageSpinner } from '@/components/page';
import { ServerStateIcon } from '@/components/server-status';
import { Button } from '@/components/ui/button';
import { accountOf } from '@/lib/sessionSync';
import type { Role } from '@/lib/types';
import { homePathFor, useAuth } from './auth';
import { SessionNotice } from './SessionNotice';
import { useRetryServer, useSessionStatus } from './session-status';

/** Shown instead of a protected page when the server could not say who this is. */
function SessionUnavailable() {
  const state = useSessionStatus();
  const retry = useRetryServer();
  if (!state) return <FullPageSpinner />;
  return (
    <div
      role="alert"
      className="flex min-h-dvh flex-col items-center justify-center px-6 text-center"
    >
      <ServerStateIcon state={state} className="mb-4 size-8 text-muted-foreground" />
      <h1 className="text-base font-semibold">{state.title}</h1>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{state.message}</p>
      <div className="mt-6 flex gap-2">
        <Button onClick={() => void retry()}>Try again</Button>
        <Button asChild variant="outline">
          <Link to="/verify">Verify a certificate</Link>
        </Button>
      </div>
    </div>
  );
}

/**
 * Routes that need a session. Nothing protected renders until the server has confirmed who this is;
 * unauthenticated users go to /login and come back afterwards.
 */
export function RequireAuth() {
  const { data, me, isError, failureCount } = useAuth();
  const location = useLocation();
  // Protected pages stay open only while the session can be confirmed. One failed re-check is
  // tolerated; after that the cached pages close, because the session may have ended meanwhile.
  if ((isError && data === undefined) || (me && (isError || failureCount >= 2))) {
    return <SessionUnavailable />;
  }
  if (data === undefined)
    return (
      <>
        <FullPageSpinner />
        <SessionNotice />
      </>
    );
  if (!me) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  // A different account never inherits the previous one's page state
  return <Outlet key={accountOf(me)} />;
}

/**
 * Sign-in / sign-up pages render at once; signed-in users are sent to their home page as soon as the
 * server says so.
 */
export function GuestOnly() {
  const { me } = useAuth();
  if (me) return <Navigate to={homePathFor(me)} replace />;
  return <Outlet />;
}

/** Institution and platform pages: students are sent to their own portal. */
export function StaffOnly() {
  const { role } = useAuth();
  if (role === 'STUDENT') return <Navigate to="/student" replace />;
  return <Outlet />;
}

export function HomeRedirect() {
  const { me, isLoading } = useAuth();
  if (isLoading) return <FullPageSpinner />;
  return <Navigate to={me ? homePathFor(me) : '/login'} replace />;
}

export function Forbidden({ message }: { message?: string }) {
  const { me } = useAuth();
  return (
    <div className="flex flex-col items-center py-20 text-center">
      <div className="mb-4 flex size-11 items-center justify-center rounded-full bg-muted">
        <ShieldX className="size-5 text-muted-foreground" aria-hidden />
      </div>
      <h1 className="text-base font-semibold">You don’t have access to this page</h1>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">
        {message ?? 'Ask an administrator of your institution if you need access.'}
      </p>
      <Button asChild variant="outline" className="mt-6">
        <Link to={homePathFor(me)}>Go to your home page</Link>
      </Button>
    </div>
  );
}

/** Renders children only for the given roles (the API enforces the same rules). */
export function RequireRole({ roles, children }: { roles: Role[]; children?: ReactNode }) {
  const { role } = useAuth();
  if (!role || !roles.includes(role)) return <Forbidden />;
  return children ? <>{children}</> : <Outlet />;
}
