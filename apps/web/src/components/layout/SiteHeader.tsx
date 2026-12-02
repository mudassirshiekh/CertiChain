import { ChevronDown, GraduationCap, Landmark, LogIn, Menu } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink } from 'react-router';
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
import { useAuth } from '@/features/auth/auth';
import { homePathFor } from '@/features/auth/auth';
import { SessionNotice } from '@/features/auth/SessionNotice';
import { ThemeToggle } from '@/features/theme/ThemeToggle';
import { PUBLIC_NAV } from '@/layouts/navigation';
import { cn } from '@/lib/utils';

const linkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'rounded-md px-2.5 py-1.5 text-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
    isActive ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
  );

function PortalMenu({ label }: { label: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {label} <ChevronDown className="size-3.5" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Institutions
        </DropdownMenuLabel>
        <DropdownMenuItem asChild>
          <Link to="/login">
            <Landmark /> Institution sign in
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/register">
            <Landmark /> Register an institution
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Students
        </DropdownMenuLabel>
        <DropdownMenuItem asChild>
          <Link to="/student/login">
            <GraduationCap /> Student sign in
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/student/register">
            <GraduationCap /> Create a student account
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The global header of every public page (home, verification, employer portal, Blockchain Lab,
 * institution profiles, authentication). One component, so navigation is the same everywhere.
 */
export function SiteHeader({ className }: { className?: string }) {
  const { me } = useAuth();
  const [open, setOpen] = useState(false);
  return (
    <>
      <header
        className={cn('sticky top-0 z-40 border-b bg-background/85 backdrop-blur', className)}
      >
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-8">
          <Link to="/" aria-label="CertiChain home" className="shrink-0">
            <Logo />
          </Link>
          <nav aria-label="Public" className="hidden items-center gap-1 lg:flex">
            {PUBLIC_NAV.filter((n) => n.to !== '/').map((n) => (
              <NavLink key={n.to} to={n.to} className={linkClass}>
                {n.label}
              </NavLink>
            ))}
            {!me && <PortalMenu label="Portals" />}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle />
            {me ? (
              <Button asChild variant="brand" size="lg" className="hidden sm:inline-flex">
                <Link to={homePathFor(me)}>Open my account</Link>
              </Button>
            ) : (
              <>
                <Button asChild variant="ghost" size="lg" className="hidden sm:inline-flex">
                  <Link to="/login">Sign in</Link>
                </Button>
                <Button asChild variant="brand" size="lg" className="hidden sm:inline-flex">
                  <Link to="/register">Get started</Link>
                </Button>
              </>
            )}
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu">
                  <Menu />
                </Button>
              </SheetTrigger>
              <SheetContent side="right" className="flex w-80 flex-col gap-0 p-0">
                <SheetTitle className="sr-only">Menu</SheetTitle>
                <SheetDescription className="sr-only">Site navigation</SheetDescription>
                <div className="flex h-16 items-center border-b px-5">
                  <Logo />
                </div>
                <nav aria-label="Mobile" className="flex flex-1 flex-col gap-1 overflow-y-auto p-3">
                  {PUBLIC_NAV.map(({ to, label, icon: Icon }) => (
                    <NavLink
                      key={to}
                      to={to}
                      end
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
                  <div className="my-2 border-t" />
                  {me ? (
                    <Link
                      to={homePathFor(me)}
                      onClick={() => setOpen(false)}
                      className="flex items-center gap-2.5 rounded-md px-3 py-2.5 text-sm font-medium"
                    >
                      <LogIn className="size-4" aria-hidden /> Open my account
                    </Link>
                  ) : (
                    <>
                      <Link
                        to="/login"
                        onClick={() => setOpen(false)}
                        className="flex items-center gap-2.5 rounded-md px-3 py-2.5 text-sm"
                      >
                        <Landmark className="size-4" aria-hidden /> Institution sign in
                      </Link>
                      <Link
                        to="/register"
                        onClick={() => setOpen(false)}
                        className="flex items-center gap-2.5 rounded-md px-3 py-2.5 text-sm"
                      >
                        <Landmark className="size-4" aria-hidden /> Register an institution
                      </Link>
                      <Link
                        to="/student/login"
                        onClick={() => setOpen(false)}
                        className="flex items-center gap-2.5 rounded-md px-3 py-2.5 text-sm"
                      >
                        <GraduationCap className="size-4" aria-hidden /> Student sign in
                      </Link>
                      <Link
                        to="/student/register"
                        onClick={() => setOpen(false)}
                        className="flex items-center gap-2.5 rounded-md px-3 py-2.5 text-sm"
                      >
                        <GraduationCap className="size-4" aria-hidden /> Create a student account
                      </Link>
                    </>
                  )}
                </nav>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </header>
      <SessionNotice />
    </>
  );
}
