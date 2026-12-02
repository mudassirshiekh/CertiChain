import {
  ChevronRight,
  ChevronsLeft,
  ChevronsUpDown,
  Clock3,
  FlaskConical,
  Globe,
  KeyRound,
  LogOut,
  Menu,
  Search,
  Settings,
  ShieldAlert,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { CommandPalette } from '@/components/layout/CommandPalette';
import { Logo } from '@/components/logo';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { EmailVerifyBanner } from '@/features/auth/EmailVerifyBanner';
import { useAuth, useLogout } from '@/features/auth/auth';
import { useOpenSigningJobs } from '@/features/anchoring/api';
import { ThemeToggle } from '@/features/theme/ThemeToggle';
import { ROLE_LABELS } from '@/lib/labels';
import type { Role } from '@/lib/types';
import { cn } from '@/lib/utils';
import { CRUMBS, navFor } from './navigation';

const SIDEBAR_KEY = 'certichain-sidebar';

function Navigation({
  role,
  collapsed = false,
  onNavigate,
}: {
  role: Role;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const { institution } = useAuth();
  const groups = navFor(role);
  return (
    <nav aria-label="Main" className="flex flex-col gap-5">
      {groups.map((group) => (
        <div key={group.section}>
          <p
            className={cn(
              'mb-1.5 px-2.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase',
              collapsed && 'sr-only',
            )}
          >
            {group.section}
          </p>
          {collapsed && <div className="mx-2 mb-1 border-t" aria-hidden />}
          <ul className="flex flex-col gap-0.5">
            {group.items.map(({ to, label, icon: Icon, end }) => (
              <li key={to}>
                <NavLink
                  to={to}
                  end={end ?? to === '/dashboard'}
                  onClick={onNavigate}
                  title={collapsed ? label : undefined}
                  className={({ isActive }) =>
                    cn(
                      'group relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      collapsed && 'justify-center px-0',
                      isActive
                        ? 'bg-sidebar-accent font-medium text-foreground'
                        : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground',
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && (
                        <span
                          className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-primary"
                          aria-hidden
                        />
                      )}
                      <Icon
                        className={cn('size-4 shrink-0', isActive && 'text-primary')}
                        aria-hidden
                      />
                      <span className={cn(collapsed && 'sr-only')}>{label}</span>
                    </>
                  )}
                </NavLink>
              </li>
            ))}
            {group.section === 'Verification and trust' && institution?.publicProfileEnabled && (
              <li>
                <NavLink
                  to={`/institutions/${institution.slug}`}
                  onClick={onNavigate}
                  title={collapsed ? 'Public institution profile' : undefined}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors',
                      collapsed && 'justify-center px-0',
                      isActive
                        ? 'bg-sidebar-accent font-medium'
                        : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground',
                    )
                  }
                >
                  <Globe className="size-4 shrink-0" aria-hidden />
                  <span className={cn(collapsed && 'sr-only')}>Public institution profile</span>
                </NavLink>
              </li>
            )}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Breadcrumbs for nested pages only (a top-level page needs none). */
function Breadcrumbs() {
  const { pathname } = useLocation();
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const crumbs = parts.map((p, i) => ({
    href: '/' + parts.slice(0, i + 1).join('/'),
    label: CRUMBS[p] ?? (/^[0-9a-f-]{8,}$/i.test(p) ? 'Details' : p),
  }));
  return (
    <nav
      aria-label="Breadcrumb"
      className="mb-4 flex flex-wrap items-center gap-1 text-xs text-muted-foreground"
    >
      {crumbs.map((c, i) => (
        <span key={c.href} className="inline-flex items-center gap-1">
          {i > 0 && <ChevronRight className="size-3" aria-hidden />}
          {i === crumbs.length - 1 ? (
            <span aria-current="page" className="text-foreground">
              {c.label}
            </span>
          ) : (
            <Link to={c.href} className="hover:text-foreground hover:underline">
              {c.label}
            </Link>
          )}
        </span>
      ))}
    </nav>
  );
}

function UserMenu() {
  const { user, institution } = useAuth();
  const logout = useLogout();
  const navigate = useNavigate();
  if (!user) return null;
  const initials = user.name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Account menu, ${user.name}`}
          className="flex items-center gap-2.5 rounded-lg p-1 pr-2 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-gradient text-xs font-semibold text-white">
            {initials}
          </span>
          <span className="hidden min-w-0 md:block">
            <span className="block max-w-36 truncate text-sm font-medium">{user.name}</span>
            <span className="block max-w-36 truncate text-xs text-muted-foreground">
              {institution?.name ?? ROLE_LABELS[user.role]}
            </span>
          </span>
          <ChevronsUpDown className="hidden size-4 text-muted-foreground md:block" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="font-normal">
          <p className="truncate text-sm font-medium">{user.name}</p>
          <p className="truncate text-xs text-muted-foreground">{user.email}</p>
          <p className="mt-1 text-xs text-muted-foreground">{ROLE_LABELS[user.role]}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/settings">
            <Settings /> Settings
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() =>
            logout.mutate(undefined, {
              onSuccess: () => navigate('/login', { replace: true }),
              onError: () => {
                toast.error('Sign-out failed on the server; you have been signed out locally.');
                navigate('/login', { replace: true });
              },
            })
          }
        >
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Sandbox institutions are never mistaken for verified ones. */
function DemoBanner() {
  const { institution } = useAuth();
  if (!institution?.isDemo) return null;
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 border-b border-red-ink/25 bg-red-soft px-4 py-2.5 text-sm sm:px-8"
    >
      <FlaskConical className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      <p className="text-red-ink">
        <span className="font-medium">Demo sandbox.</span> This institution is not verified. The
        certificates you issue are labelled unverified test records on the PDF and in public
        verification.
      </p>
    </div>
  );
}

/** Wallet-signing institutions: certificates and revocations waiting for a wallet signature. */
function PendingSignaturesNotice() {
  const { institution, isInstitutionUser } = useAuth();
  const approved = institution?.status === 'APPROVED';
  const jobs = useOpenSigningJobs(isInstitutionUser && approved);
  const open = jobs.data?.data ?? [];
  if (open.length === 0) return null;
  const first = open[0]!.certificate;
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 border-b border-amber-ink/25 bg-amber-soft px-4 py-2.5 text-sm sm:px-8"
    >
      <KeyRound className="mt-0.5 size-4 shrink-0 text-amber" aria-hidden />
      <p className="text-amber-ink">
        {open.length === 1 ? '1 item is' : `${open.length} items are`} waiting for your wallet
        signature.{' '}
        {first && (
          <Link
            to={`/certificates/${first.id}`}
            className="font-medium underline underline-offset-4"
          >
            Open {first.code}
          </Link>
        )}
      </p>
    </div>
  );
}

function StatusBanner() {
  const { institution } = useAuth();
  if (!institution || institution.status === 'APPROVED') return null;
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 border-b border-amber-ink/25 bg-amber-soft px-4 py-2.5 text-sm sm:px-8"
    >
      {institution.status === 'PENDING' ? (
        <Clock3 className="mt-0.5 size-4 shrink-0 text-amber" aria-hidden />
      ) : (
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      )}
      <p className="text-amber-ink">
        {institution.status === 'PENDING'
          ? 'Your institution is awaiting approval by CertiChain. You can set up recipients and templates now; issuing certificates and inviting colleagues unlock once approved.'
          : `Your institution is ${institution.status.toLowerCase()}.${institution.statusReason ? ` Reason: ${institution.statusReason}` : ''}`}
      </p>
    </div>
  );
}

export function AppLayout() {
  const { role } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) === 'collapsed';
    } catch {
      return false;
    }
  });
  const { pathname } = useLocation();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toggleCollapsed = () =>
    setCollapsed((c) => {
      try {
        localStorage.setItem(SIDEBAR_KEY, c ? 'expanded' : 'collapsed');
      } catch {
        /* the preference just lasts for this visit */
      }
      return !c;
    });

  if (!role) return null;

  return (
    <div className="min-h-dvh bg-background">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>

      <header className="fixed inset-x-0 top-0 z-40 flex h-14 items-center gap-3 border-b bg-background/85 px-3 backdrop-blur sm:px-4">
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu">
              <Menu />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="flex w-72 flex-col p-0">
            <SheetTitle className="sr-only">Navigation</SheetTitle>
            <SheetDescription className="sr-only">Main navigation</SheetDescription>
            <div className="flex h-14 items-center border-b px-5">
              <Logo />
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-4">
              <Navigation role={role} onNavigate={() => setMobileOpen(false)} />
            </div>
          </SheetContent>
        </Sheet>
        <Link to="/" aria-label="CertiChain home" className="shrink-0">
          <Logo />
        </Link>
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          className="ml-2 hidden h-9 max-w-md flex-1 items-center gap-2 rounded-lg border bg-card px-3 text-left text-sm text-muted-foreground transition-colors hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:flex"
        >
          <Search className="size-4" aria-hidden />
          <span className="flex-1 truncate">Search pages or paste a certificate ID…</span>
          <kbd className="rounded border bg-muted px-1.5 py-0.5 text-[10px] font-medium">
            Ctrl K
          </kbd>
        </button>
        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="sm:hidden"
            aria-label="Search"
            onClick={() => setPaletteOpen(true)}
          >
            <Search />
          </Button>
          <nav aria-label="Quick links" className="hidden items-center gap-1 xl:flex">
            <Link
              to="/verify"
              className="rounded-md px-2.5 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              Verify
            </Link>
            <Link
              to="/employers"
              className="rounded-md px-2.5 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              Employers
            </Link>
            <Link
              to="/lab"
              className="rounded-md px-2.5 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              Blockchain Lab
            </Link>
          </nav>
          <ThemeToggle />
          <UserMenu />
        </div>
      </header>

      <aside
        className={cn(
          'fixed top-14 bottom-0 left-0 z-30 hidden flex-col border-r bg-sidebar transition-[width] duration-200 lg:flex',
          collapsed ? 'w-[4.25rem]' : 'w-64',
        )}
      >
        <div className="flex-1 overflow-y-auto px-3 py-4">
          <Navigation role={role} collapsed={collapsed} />
        </div>
        <div className="border-t p-2">
          <Button
            variant="ghost"
            size="sm"
            className={cn('w-full', collapsed ? 'justify-center' : 'justify-start')}
            onClick={toggleCollapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
          >
            <ChevronsLeft
              className={cn('transition-transform', collapsed && 'rotate-180')}
              aria-hidden
            />
            <span className={cn(collapsed && 'sr-only')}>Collapse</span>
          </Button>
        </div>
      </aside>

      <div
        className={cn(
          'pt-14 transition-[padding] duration-200',
          collapsed ? 'lg:pl-[4.25rem]' : 'lg:pl-64',
        )}
      >
        <StatusBanner />
        <DemoBanner />
        <PendingSignaturesNotice />
        <main
          id="main"
          key={pathname.split('/')[1]}
          className="mx-auto w-full max-w-7xl animate-page px-4 py-6 sm:px-8 sm:py-8"
        >
          <EmailVerifyBanner />
          <Breadcrumbs />
          <Outlet />
        </main>
      </div>
      <CommandPalette role={role} open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  );
}
