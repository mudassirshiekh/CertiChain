import {
  Building2,
  ChevronsUpDown,
  Clock3,
  FileStack,
  LayoutDashboard,
  LayoutTemplate,
  LogOut,
  Menu,
  ScrollText,
  Settings,
  ShieldAlert,
  Users,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Award } from 'lucide-react';
import { Logo } from '@/components/logo';
import { ROLE_LABELS } from '@/lib/labels';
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
import { useAuth, useLogout } from '@/features/auth/auth';
import type { Role } from '@/lib/types';
import { cn } from '@/lib/utils';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  roles: Role[];
}

const INSTITUTION: Role[] = ['INSTITUTION_ADMIN', 'ISSUER'];

const NAV: { section?: string; items: NavItem[] }[] = [
  {
    items: [
      { to: '/dashboard', label: 'Overview', icon: LayoutDashboard, roles: INSTITUTION },
      { to: '/certificates', label: 'Certificates', icon: Award, roles: INSTITUTION },
      { to: '/batches', label: 'Bulk issuance', icon: FileStack, roles: INSTITUTION },
      { to: '/recipients', label: 'Recipients', icon: Users, roles: INSTITUTION },
      { to: '/templates', label: 'Templates', icon: LayoutTemplate, roles: INSTITUTION },
    ],
  },
  {
    section: 'Administration',
    items: [
      {
        to: '/admin/institutions',
        label: 'Institutions',
        icon: Building2,
        roles: ['PLATFORM_ADMIN'],
      },
      { to: '/team', label: 'Team', icon: UsersRound, roles: ['INSTITUTION_ADMIN'] },
      {
        to: '/activity',
        label: 'Activity log',
        icon: ScrollText,
        roles: ['INSTITUTION_ADMIN', 'PLATFORM_ADMIN'],
      },
      {
        to: '/settings',
        label: 'Settings',
        icon: Settings,
        roles: ['INSTITUTION_ADMIN', 'ISSUER', 'PLATFORM_ADMIN'],
      },
    ],
  },
];

function Navigation({ role, onNavigate }: { role: Role; onNavigate?: () => void }) {
  return (
    <nav aria-label="Main" className="flex flex-col gap-6">
      {NAV.map((group, i) => {
        const items = group.items.filter((item) => item.roles.includes(role));
        if (items.length === 0) return null;
        return (
          <div key={group.section ?? i}>
            {group.section && (
              <p className="mb-1.5 px-2.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                {group.section}
              </p>
            )}
            <ul className="flex flex-col gap-0.5">
              {items.map(({ to, label, icon: Icon }) => (
                <li key={to}>
                  <NavLink
                    to={to}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition-colors',
                        isActive
                          ? 'bg-sidebar-accent font-medium text-foreground'
                          : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground',
                      )
                    }
                  >
                    <Icon className="size-4 shrink-0" aria-hidden />
                    {label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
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
          className="flex w-full items-center gap-2.5 rounded-md p-1.5 text-left hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground">
            {initials}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{user.name}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {institution?.name ?? ROLE_LABELS[user.role]}
            </span>
          </span>
          <ChevronsUpDown className="size-4 text-muted-foreground" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-60">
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

function StatusBanner() {
  const { institution } = useAuth();
  if (!institution || institution.status === 'APPROVED') return null;
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 border-b border-[oklch(0.9_0.07_80)] bg-amber-soft px-4 py-2.5 text-sm sm:px-8"
    >
      {institution.status === 'PENDING' ? (
        <Clock3 className="mt-0.5 size-4 shrink-0 text-amber" aria-hidden />
      ) : (
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      )}
      <p className="text-[oklch(0.38_0.08_65)]">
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
  if (!role) return null;

  return (
    <div className="min-h-dvh lg:pl-64">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r bg-sidebar lg:flex">
        <div className="flex h-14 items-center px-5">
          <Link to="/" aria-label="CertiChain home">
            <Logo />
          </Link>
        </div>
        <div className="flex-1 overflow-y-auto px-3 py-4">
          <Navigation role={role} />
        </div>
        <div className="border-t p-3">
          <UserMenu />
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-background/90 px-4 backdrop-blur lg:hidden">
        <Link to="/" aria-label="CertiChain home">
          <Logo />
        </Link>
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Open menu">
              <Menu />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="flex w-72 flex-col p-0">
            <SheetTitle className="sr-only">Navigation</SheetTitle>
            <SheetDescription className="sr-only">Main navigation</SheetDescription>
            <div className="flex h-14 items-center px-5">
              <Logo />
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-2">
              <Navigation role={role} onNavigate={() => setMobileOpen(false)} />
            </div>
            <div className="border-t p-3">
              <UserMenu />
            </div>
          </SheetContent>
        </Sheet>
      </header>

      <StatusBanner />
      <main id="main" className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
        <Outlet />
      </main>
    </div>
  );
}
