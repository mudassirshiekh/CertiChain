import { Link } from 'react-router';
import { Logo } from '@/components/logo';

/** Footer of the public pages: only links to pages that exist. */
export function SiteFooter() {
  return (
    <footer className="border-t bg-card/50">
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-8 sm:flex-row sm:items-start sm:justify-between sm:px-8">
        <div className="max-w-xs">
          <Logo />
          <p className="mt-3 text-xs text-muted-foreground">
            Issue, verify and manage certificates whose fingerprints are anchored on a blockchain.
            Personal details are never written on-chain.
          </p>
        </div>
        <nav
          aria-label="Footer"
          className="grid grid-cols-2 gap-x-12 gap-y-2 text-sm sm:grid-cols-3"
        >
          <Link className="text-muted-foreground hover:text-foreground" to="/verify">
            Verify a certificate
          </Link>
          <Link className="text-muted-foreground hover:text-foreground" to="/employers">
            Employer verification
          </Link>
          <Link className="text-muted-foreground hover:text-foreground" to="/lab">
            Blockchain Lab
          </Link>
          <Link className="text-muted-foreground hover:text-foreground" to="/login">
            Institution sign in
          </Link>
          <Link className="text-muted-foreground hover:text-foreground" to="/student/login">
            Student sign in
          </Link>
          <Link className="text-muted-foreground hover:text-foreground" to="/register">
            Register an institution
          </Link>
        </nav>
      </div>
    </footer>
  );
}
