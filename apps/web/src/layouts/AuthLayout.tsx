import { Layers, ShieldCheck, Zap } from 'lucide-react';
import type { ReactNode } from 'react';
import { CertificateArt } from '@/components/brand/CertificateArt';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { Logo } from '@/components/logo';

const POINTS = [
  {
    icon: Zap,
    title: 'Issue instantly',
    text: 'Create verifiable certificates one at a time or in bulk.',
  },
  {
    icon: ShieldCheck,
    title: 'Tamper-proof',
    text: 'Each certificate’s fingerprint is anchored on a blockchain.',
  },
  {
    icon: Layers,
    title: 'Manage at scale',
    text: 'Templates, recipients, badges and analytics in one place.',
  },
];

/** Split-screen layout for sign-in, sign-up, recovery and claim pages. */
export function AuthLayout({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <SiteHeader />
      <main className="relative flex flex-1 items-center overflow-hidden">
        <div
          className="pointer-events-none absolute inset-0"
          style={{ backgroundImage: 'var(--glow)' }}
          aria-hidden
        />
        <div className="relative mx-auto grid w-full max-w-7xl items-center gap-10 px-4 py-8 sm:px-8 sm:py-12 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-20">
          <div className="mx-auto w-full max-w-[26rem] animate-page">
            <div className="surface-card p-6 sm:p-8">
              <div className="mb-6 flex flex-col items-center gap-2 text-center">
                <Logo className="[&_img]:h-10" />
                <p className="text-[10px] font-medium tracking-[0.22em] text-muted-foreground uppercase">
                  Issue · Verify · Manage certificates
                </p>
              </div>
              <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
              {description && (
                <p className="mt-1.5 mb-5 text-sm text-muted-foreground">{description}</p>
              )}
              <div className={description ? '' : 'mt-5'}>{children}</div>
            </div>
            {footer && (
              <div className="mt-6 text-center text-sm text-muted-foreground">{footer}</div>
            )}
          </div>
          <aside className="hidden lg:block" aria-label="About CertiChain">
            <h2 className="max-w-md text-4xl font-semibold tracking-tight text-balance">
              Verify and manage trusted certificates
            </h2>
            <p className="mt-4 max-w-md text-base text-muted-foreground">
              A secure platform for issuing, verifying and managing tamper-evident credentials,
              anchored on a blockchain.
            </p>
            <CertificateArt className="mt-8 w-full max-w-lg" />
            <ul className="mt-8 grid max-w-xl grid-cols-3 gap-6">
              {POINTS.map(({ icon: Icon, title: t, text }) => (
                <li key={t}>
                  <Icon className="size-5 text-primary" aria-hidden />
                  <p className="mt-2 text-sm font-medium">{t}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{text}</p>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      </main>
    </div>
  );
}
