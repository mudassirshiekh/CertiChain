import { lazy, Suspense, type ComponentType } from 'react';
import { createBrowserRouter, type RouteObject } from 'react-router';
import { NotFound } from '@/components/not-found';
import { FullPageSpinner } from '@/components/page';
import { Skeleton } from '@/components/ui/skeleton';
import { GuestOnly, HomeRedirect, RequireAuth, RequireRole } from '@/features/auth/guards';
import { AppLayout } from '@/layouts/AppLayout';

/** Code-split page: each route's code (and heavy libraries like charts) loads on demand. */
function page(load: () => Promise<ComponentType>, fallback: 'app' | 'full' = 'app') {
  const Component = lazy(async () => ({ default: await load() }));
  return (
    <Suspense
      fallback={
        fallback === 'full' ? (
          <FullPageSpinner />
        ) : (
          <div className="grid gap-4" aria-busy="true">
            <Skeleton className="h-8 w-56" />
            <Skeleton className="h-64" />
          </div>
        )
      }
    >
      <Component />
    </Suspense>
  );
}

const verify = page(() => import('@/features/verify/VerifyPage').then((m) => m.VerifyPage), 'full');

export const routes: RouteObject[] = [
  { path: '/', element: <HomeRedirect /> },
  // Public
  { path: '/verify', element: verify },
  { path: '/verify/:code', element: verify },
  {
    path: '/invite/:token',
    element: page(
      () => import('@/features/auth/AcceptInvitePage').then((m) => m.AcceptInvitePage),
      'full',
    ),
  },
  {
    element: <GuestOnly />,
    children: [
      {
        path: '/login',
        element: page(() => import('@/features/auth/LoginPage').then((m) => m.LoginPage), 'full'),
      },
      {
        path: '/register',
        element: page(
          () => import('@/features/auth/RegisterPage').then((m) => m.RegisterPage),
          'full',
        ),
      },
    ],
  },
  // Signed in
  {
    element: <RequireAuth />,
    children: [
      {
        element: <AppLayout />,
        children: [
          {
            element: <RequireRole roles={['INSTITUTION_ADMIN', 'ISSUER']} />,
            children: [
              {
                path: '/dashboard',
                element: page(() =>
                  import('@/features/dashboard/DashboardPage').then((m) => m.DashboardPage),
                ),
              },
              {
                path: '/certificates',
                element: page(() =>
                  import('@/features/certificates/CertificatesPage').then(
                    (m) => m.CertificatesPage,
                  ),
                ),
              },
              {
                path: '/certificates/new',
                element: page(() =>
                  import('@/features/certificates/IssueCertificatePage').then(
                    (m) => m.IssueCertificatePage,
                  ),
                ),
              },
              {
                path: '/certificates/:id',
                element: page(() =>
                  import('@/features/certificates/CertificateDetailPage').then(
                    (m) => m.CertificateDetailPage,
                  ),
                ),
              },
              {
                path: '/batches',
                element: page(() =>
                  import('@/features/batches/BatchesPage').then((m) => m.BatchesPage),
                ),
              },
              {
                path: '/batches/new',
                element: page(() =>
                  import('@/features/batches/NewBatchPage').then((m) => m.NewBatchPage),
                ),
              },
              {
                path: '/batches/:id',
                element: page(() =>
                  import('@/features/batches/BatchesPage').then((m) => m.BatchDetailPage),
                ),
              },
              {
                path: '/recipients',
                element: page(() =>
                  import('@/features/recipients/RecipientsPage').then((m) => m.RecipientsPage),
                ),
              },
              {
                path: '/templates',
                element: page(() =>
                  import('@/features/templates/TemplatesPage').then((m) => m.TemplatesPage),
                ),
              },
            ],
          },
          {
            element: <RequireRole roles={['INSTITUTION_ADMIN']} />,
            children: [
              {
                path: '/team',
                element: page(() => import('@/features/admin/TeamPage').then((m) => m.TeamPage)),
              },
            ],
          },
          {
            element: <RequireRole roles={['INSTITUTION_ADMIN', 'PLATFORM_ADMIN']} />,
            children: [
              {
                path: '/activity',
                element: page(() =>
                  import('@/features/activity/ActivityPage').then((m) => m.ActivityPage),
                ),
              },
            ],
          },
          {
            element: <RequireRole roles={['PLATFORM_ADMIN']} />,
            children: [
              {
                path: '/admin/institutions',
                element: page(() =>
                  import('@/features/admin/InstitutionsPage').then((m) => m.InstitutionsPage),
                ),
              },
            ],
          },
          {
            path: '/settings',
            element: page(() =>
              import('@/features/admin/SettingsPage').then((m) => m.SettingsPage),
            ),
          },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
];

export const createRouter = () => createBrowserRouter(routes);
