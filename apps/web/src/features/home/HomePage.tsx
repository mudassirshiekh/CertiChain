import {
  ArrowRight,
  Briefcase,
  FileSearch,
  GraduationCap,
  Landmark,
  QrCode,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { Link, Navigate } from 'react-router';
import { CertificateArt } from '@/components/brand/CertificateArt';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { FullPageSpinner } from '@/components/page';
import { Button } from '@/components/ui/button';
import { homePathFor, useAuth } from '@/features/auth/auth';

const AUDIENCES = [
  {
    to: '/register',
    icon: Landmark,
    title: 'Institutions',
    text: 'Issue certificates and skill badges, design templates, track verification and manage your team.',
    cta: 'Register an institution',
  },
  {
    to: '/student/register',
    icon: GraduationCap,
    title: 'Students',
    text: 'Keep every certificate you earned in one wallet, share them with consent and download originals.',
    cta: 'Create a student account',
  },
  {
    to: '/employers',
    icon: Briefcase,
    title: 'Employers',
    text: 'Check a list of credentials at once by ID or by the PDF itself. Nothing to sign up for.',
    cta: 'Open employer verification',
  },
];

const STEPS = [
  {
    icon: QrCode,
    title: 'Scan or enter the ID',
    text: 'Use the QR code on the certificate or type its CertiChain ID.',
  },
  {
    icon: Upload,
    title: 'Optionally add the PDF',
    text: 'The file is fingerprinted in your browser. It is never uploaded.',
  },
  {
    icon: FileSearch,
    title: 'Read the evidence',
    text: 'We compare against the blockchain record and show revoked, expired, modified or demo credentials honestly.',
  },
];

/** Public landing page. Signed-in users go straight to their own home. */
export function HomePage() {
  const { me, isLoading } = useAuth();
  if (isLoading) return <FullPageSpinner />;
  if (me) return <Navigate to={homePathFor(me)} replace />;
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <SiteHeader />
      <main className="flex-1">
        <section className="relative overflow-hidden">
          <div
            className="pointer-events-none absolute inset-0"
            style={{ backgroundImage: 'var(--glow)' }}
            aria-hidden
          />
          <div className="relative mx-auto grid max-w-7xl items-center gap-10 px-4 py-14 sm:px-8 sm:py-20 lg:grid-cols-2">
            <div className="animate-page">
              <p className="inline-flex items-center gap-1.5 rounded-full border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
                <ShieldCheck className="size-3.5 text-teal" aria-hidden /> Blockchain-anchored
                certificates
              </p>
              <h1 className="mt-5 text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
                Verify and manage trusted certificates
              </h1>
              <p className="mt-4 max-w-lg text-base text-muted-foreground">
                A secure platform for issuing, verifying and managing tamper-evident credentials.
                Anyone can check a certificate in seconds, and no personal details are ever written
                on-chain.
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Button asChild variant="brand" className="h-10 px-4">
                  <Link to="/verify">
                    Verify a certificate <ArrowRight />
                  </Link>
                </Button>
                <Button asChild variant="outline" className="h-10 px-4">
                  <Link to="/login">Sign in</Link>
                </Button>
              </div>
            </div>
            <CertificateArt className="mx-auto w-full max-w-xl" />
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-4 py-12 sm:px-8" aria-labelledby="how">
          <h2 id="how" className="text-2xl font-semibold tracking-tight">
            How verification works
          </h2>
          <ol className="mt-6 grid gap-4 md:grid-cols-3">
            {STEPS.map(({ icon: Icon, title, text }, i) => (
              <li key={title} className="surface-card p-5">
                <span className="flex size-9 items-center justify-center rounded-lg bg-accent text-primary">
                  <Icon className="size-4" aria-hidden />
                </span>
                <p className="mt-3 text-xs font-medium text-muted-foreground">Step {i + 1}</p>
                <h3 className="mt-0.5 text-sm font-semibold">{title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="mx-auto max-w-7xl px-4 pb-16 sm:px-8" aria-labelledby="who">
          <h2 id="who" className="text-2xl font-semibold tracking-tight">
            Choose your portal
          </h2>
          <ul className="mt-6 grid gap-4 md:grid-cols-3">
            {AUDIENCES.map(({ to, icon: Icon, title, text, cta }) => (
              <li
                key={title}
                className="flex flex-col surface-card p-5 transition-colors hover:border-primary/40"
              >
                <span className="flex size-9 items-center justify-center rounded-lg bg-accent text-primary">
                  <Icon className="size-4" aria-hidden />
                </span>
                <h3 className="mt-3 text-base font-semibold">{title}</h3>
                <p className="mt-1 flex-1 text-sm text-muted-foreground">{text}</p>
                <Link
                  to={to}
                  className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
                >
                  {cta} <ArrowRight className="size-3.5" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
