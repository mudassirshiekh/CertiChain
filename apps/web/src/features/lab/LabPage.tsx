import { SiteHeader } from '@/components/layout/SiteHeader';
import { FlaskConical } from 'lucide-react';
import { Pill } from '@/components/status';
import { LiveEvidence } from './LiveEvidence';
import {
  FlowVisualizer,
  GasCalculator,
  HashGenerator,
  LifecycleSimulator,
  TamperSimulator,
} from './Simulations';

const SECTIONS = [
  ['hash', 'Hashing'],
  ['tamper', 'Tampering'],
  ['flow', 'Transaction flow'],
  ['lifecycle', 'Lifecycle'],
  ['gas', 'Gas fees'],
  ['live', 'Live evidence'],
] as const;

/** Public Blockchain Lab: learn by doing, with simulations clearly separated from real evidence. */
export function LabPage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10 sm:py-14">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex size-11 items-center justify-center rounded-full bg-teal-soft">
            <FlaskConical className="size-5 text-teal" aria-hidden />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Blockchain Lab</h1>
          <p className="mx-auto mt-2 max-w-xl text-sm text-muted-foreground">
            See how a certificate fingerprint, a transaction and a revocation work, in plain
            language. No wallet, account or sign-in is needed.
          </p>
        </div>

        <div
          role="note"
          className="mb-6 grid gap-2 rounded-xl border bg-card p-4 text-sm sm:grid-cols-2"
        >
          <p>
            <Pill tone="amber">Simulation</Pill> Sections 1–5 are teaching tools running in your
            browser with made-up data. They never touch a blockchain. (The hashing itself is the
            real SHA-256.)
          </p>
          <p>
            <Pill tone="teal">Real, read-only</Pill> Section 6 reads genuine demo certificates from
            a public test blockchain. Nothing is written, signed or paid.
          </p>
        </div>

        <nav aria-label="Lab sections" className="mb-6 flex flex-wrap gap-2 text-sm">
          {SECTIONS.map(([id, label]) => (
            <a
              key={id}
              href={`#${id}`}
              className="rounded-full border px-3 py-1 text-muted-foreground hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {label}
            </a>
          ))}
        </nav>

        <div className="grid gap-6">
          <HashGenerator />
          <TamperSimulator />
          <FlowVisualizer />
          <LifecycleSimulator />
          <GasCalculator />
          <LiveEvidence />
        </div>
      </main>
    </div>
  );
}
