import { ShieldX } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { ErrorState, FullPageSpinner } from '@/components/page';
import { Button } from '@/components/ui/button';
import type { Role } from '@/lib/types';
import { homePathFor, useAuth } from './auth';

/** Routes that need a session. Unauthenticated users go to /login and come back afterwards. */
export function RequireAuth() {
  const { me, isLoading, isError, error, refetch } = useAuth();
  const location = useLocation();
  if (isLoading) return <FullPageSpinner />;
  if (isError)
    return (
      <ErrorState error={error} onRetry={() => refetch()} className="min-h-dvh justify-center" />
    );
  if (!me) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return <Outlet />;
}

/** Sign-in / sign-up pages: signed-in users are sent to their home page. */
export function GuestOnly() {
  const { me, isLoading } = useAuth();
  if (isLoading) return <FullPageSpinner />;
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
