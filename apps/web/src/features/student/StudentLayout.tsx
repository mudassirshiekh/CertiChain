import { LogOut, Menu } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { toast } from 'sonner';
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
import { ThemeToggle } from '@/features/theme/ThemeToggle';
import { STUDENT_NAV } from '@/layouts/navigation';
import { cn } from '@/lib/utils';

/** Frame for the student portal: personal navigation only, no institution tools. */
export function StudentLayout() {
  const { user } = useAuth();
  const logout = useLogout();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const signOut = () =>
    logout.mutate(undefined, {
      onSuccess: () => navigate('/student/login', { replace: true }),
      onError: () => {
        toast.error('Sign-out failed on the server; you have been signed out locally.');
        navigate('/student/login', { replace: true });
      },
    });
  const initials = (user?.name ?? '?')
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  const linkClass = ({ isActive }: { isActive: boolean }) =>
    cn(
      'rounded-md px-2.5 py-1.5 text-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
      isActive ? 'bg-sidebar-accent font-medium text-foreground' : 'text-muted-foreground',
    );
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4 sm:px-8">
          <Link to="/student" aria-label="CertiChain student wallet" className="shrink-0">
            <Logo />
          </Link>
          <nav aria-label="Student" className="hidden items-center gap-1 md:flex">
            {STUDENT_NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} className={linkClass}>
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`Account menu, ${user?.name ?? ''}`}
                  className="flex size-8 items-center justify-center rounded-full bg-brand-gradient text-xs font-semibold text-white focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {initials}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuLabel className="font-normal">
                  <p className="truncate text-sm font-medium">{user?.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{user?.email}</p>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={signOut}>
                  <LogOut /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="md:hidden" aria-label="Open menu">
                  <Menu />
                </Button>
              </SheetTrigger>
              <SheetContent side="right" className="flex w-72 flex-col p-0">
                <SheetTitle className="sr-only">Navigation</SheetTitle>
                <SheetDescription className="sr-only">Student navigation</SheetDescription>
                <div className="flex h-14 items-center border-b px-5">
                  <Logo />
                </div>
                <nav aria-label="Student mobile" className="flex flex-col gap-1 p-3">
                  {STUDENT_NAV.map(({ to, label, icon: Icon, end }) => (
                    <NavLink
                      key={to}
                      to={to}
                      end={end}
                      onClick={() => setOpen(false)}
                      className={({ isActive }) =>
                        cn(
                          'flex items-center gap-2.5 rounded-md px-3 py-2.5 text-sm',
                          isActive
                            ? 'bg-sidebar-accent font-medium'
                            : 'text-muted-foreground hover:bg-muted',
                        )
                      }
                    >
                      <Icon className="size-4" aria-hidden /> {label}
                    </NavLink>
                  ))}
                  <button
                    type="button"
                    onClick={signOut}
                    className="flex items-center gap-2.5 rounded-md px-3 py-2.5 text-left text-sm text-muted-foreground hover:bg-muted"
                  >
                    <LogOut className="size-4" aria-hidden /> Sign out
                  </button>
                </nav>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </header>
      <main
        key={pathname.split('/').slice(0, 3).join('/')}
        className="mx-auto w-full max-w-6xl flex-1 animate-page px-4 py-8 sm:px-8"
      >
        <EmailVerifyBanner />
        <Outlet />
      </main>
    </div>
  );
}
