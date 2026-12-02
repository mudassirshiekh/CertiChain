import { lazy, Suspense, type ComponentType } from 'react';
import { createBrowserRouter, type RouteObject } from 'react-router';
import { NotFound } from '@/components/not-found';
import { FullPageSpinner } from '@/components/page';
import { Skeleton } from '@/components/ui/skeleton';
import { GuestOnly, RequireAuth, RequireRole, StaffOnly } from '@/features/auth/guards';
import { RouteError } from '@/components/route-error';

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

const employers = page(
  () => import('@/features/employer/EmployerPage').then((m) => m.EmployerPage),
  'full',
);
const lab = page(() => import('@/features/lab/LabPage').then((m) => m.LabPage), 'full');
const institutionProfile = page(
  () =>
    import('@/features/institution/InstitutionProfilePage').then((m) => m.InstitutionProfilePage),
  'full',
);
const publicBadge = page(
  () => import('@/features/badges/PublicBadgePage').then((m) => m.PublicBadgePage),
  'full',
);
const verify = page(() => import('@/features/verify/VerifyPage').then((m) => m.VerifyPage), 'full');

// The signed-in frames (navigation, search, signing jobs) are not needed by public pages
const studentLayout = page(
  () => import('@/features/student/StudentLayout').then((m) => m.StudentLayout),
  'full',
);
const appLayout = page(() => import('@/layouts/AppLayout').then((m) => m.AppLayout), 'full');

const pages: RouteObject[] = [
  {
    path: '/',
    element: page(() => import('@/features/home/HomePage').then((m) => m.HomePage), 'full'),
  },
  // Public
  { path: '/lab', element: lab },
  { path: '/employers', element: employers },
  { path: '/institutions/:slug', element: institutionProfile },
  {
    path: '/claim/:token',
    element: page(() => import('@/features/student/ClaimPage').then((m) => m.ClaimPage), 'full'),
  },
  { path: '/badges/:code', element: publicBadge },
  {
    path: '/verify-email/:token',
    element: page(
      () => import('@/features/auth/RecoveryPages').then((m) => m.VerifyEmailPage),
      'full',
    ),
  },
  {
    path: '/reset-password/:token',
    element: page(
      () => import('@/features/auth/RecoveryPages').then((m) => m.ResetPasswordPage),
      'full',
    ),
  },
  {
    path: '/forgot-password',
    element: page(
      () => import('@/features/auth/RecoveryPages').then((m) => m.ForgotPasswordPage),
      'full',
    ),
  },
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
        path: '/student/login',
        element: page(
          () => import('@/features/student/StudentAuthPages').then((m) => m.StudentLoginPage),
          'full',
        ),
      },
      {
        path: '/student/register',
        element: page(
          () => import('@/features/student/StudentAuthPages').then((m) => m.StudentRegisterPage),
          'full',
        ),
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
        element: <RequireRole roles={['STUDENT']} />,
        children: [
          {
            element: studentLayout,
            children: [
              {
                path: '/student',
                element: page(() =>
                  import('@/features/student/StudentDashboardPage').then(
                    (m) => m.StudentDashboardPage,
                  ),
                ),
              },
              {
                path: '/student/badges',
                element: page(() =>
                  import('@/features/badges/StudentBadgesPage').then((m) => m.StudentBadgesPage),
                ),
              },
              {
                path: '/student/certificates/:id',
                element: page(() =>
                  import('@/features/student/StudentCertificatePage').then(
                    (m) => m.StudentCertificatePage,
                  ),
                ),
              },
            ],
          },
        ],
      },
      {
        element: <StaffOnly />,
        children: [
          {
            element: appLayout,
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
                    path: '/analytics',
                    element: page(() =>
                      import('@/features/analytics/AnalyticsPage').then((m) => m.AnalyticsPage),
                    ),
                  },
                  {
                    path: '/badges',
                    element: page(() =>
                      import('@/features/badges/BadgesPage').then((m) => m.BadgesPage),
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
                    path: '/templates/:id/design',
                    element: page(() =>
                      import('@/features/designer/DesignerPage').then((m) => m.DesignerPage),
                    ),
                  },
                  {
                    path: '/team',
                    element: page(() =>
                      import('@/features/admin/TeamPage').then((m) => m.TeamPage),
                    ),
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
                  {
                    path: '/admin/wallets',
                    element: page(() =>
                      import('@/features/admin/WalletApprovalsPage').then(
                        (m) => m.WalletApprovalsPage,
                      ),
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
    ],
  },
];

export const routes: RouteObject[] = [{ errorElement: <RouteError />, children: pages }];

export const createRouter = () => createBrowserRouter(routes);
