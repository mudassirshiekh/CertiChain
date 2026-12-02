import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { Panel } from '@/components/page';
import { Pill } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { gasFee, hashDifference, sha256Text } from './lib';

/** Marks everything on this page that is a teaching simulation, never blockchain evidence. */
export function SimulationBadge() {
  return <Pill tone="amber">Simulation</Pill>;
}

function Section({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-20">
      <Panel
        title={
          <span id={`${id}-title`} className="flex flex-wrap items-center gap-2">
            {title} <SimulationBadge />
          </span>
        }
        description={description}
        bodyClassName="p-5"
      >
        {children}
      </Panel>
    </section>
  );
}

function useHash(text: string) {
  const [hash, setHash] = useState('');
  useEffect(() => {
    let alive = true;
    void sha256Text(text).then((h) => alive && setHash(h));
    return () => {
      alive = false;
    };
  }, [text]);
  return hash;
}

const mono = 'font-mono text-xs break-all';

/** 1. Real SHA-256 in the browser. */
export function HashGenerator() {
  const id = useId();
  const [text, setText] = useState('Ada Lovelace completed Applied Cryptography');
  const hash = useHash(text);
  const original = useHash('Ada Lovelace completed Applied Cryptography');
  const diff = hash && original ? hashDifference(hash, original) : null;
  return (
    <Section
      id="hash"
      title="1. Hash generator"
      description="A hash is a fixed-size fingerprint of any input. Type anything: the fingerprint is computed right here in your browser with the real SHA-256 algorithm."
    >
      <label htmlFor={id} className="text-sm font-medium">
        Text to fingerprint
      </label>
      <Input
        id={id}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="mt-1"
        spellCheck={false}
      />
      <p className="mt-3 text-xs text-muted-foreground">
        SHA-256 fingerprint ({new TextEncoder().encode(text).length} bytes in, always 256 bits out)
      </p>
      <p className={mono} aria-live="polite" data-testid="hash-output">
        {hash}
      </p>
      {diff && diff.bits > 0 && (
        <p className="mt-3 text-sm text-muted-foreground" aria-live="polite">
          Compared with the starting text, <strong>{diff.bits}</strong> of {diff.totalBits} bits
          changed ({diff.chars} of {diff.totalChars} characters). Even a one-letter edit scrambles
          roughly half of the fingerprint: that is why a changed certificate is detected.
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setText((t) => (t ? t.slice(0, -1) + (t.endsWith('.') ? '!' : '.') : '.'))}
        >
          Change the last character
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setText('Ada Lovelace completed Applied Cryptography')}
        >
          Reset
        </Button>
      </div>
    </Section>
  );
}

const ORIGINAL = {
  name: 'Ada Example',
  title: 'Applied Cryptography',
  grade: 'Distinction',
  date: '2026-06-30',
};
const payload = (c: typeof ORIGINAL) => JSON.stringify([c.name, c.title, c.grade, c.date]);

/** 2. Tampering simulator with fictional data. */
export function TamperSimulator() {
  const [reg, setReg] = useState(ORIGINAL);
  const [cur, setCur] = useState(ORIGINAL);
  const registered = useHash(payload(reg));
  const current = useHash(payload(cur));
  const same = registered !== '' && registered === current;
  const field = (key: keyof typeof ORIGINAL, label: string) => (
    <label key={key} className="grid gap-1 text-sm">
      {label}
      <Input
        value={cur[key]}
        onChange={(e) => setCur((c) => ({ ...c, [key]: e.target.value }))}
        spellCheck={false}
      />
    </label>
  );
  return (
    <Section
      id="tamper"
      title="2. Tampering simulator"
      description="Fictional certificate data. The “registered” fingerprint is what a blockchain would hold; edit the copy below and watch the check fail."
    >
      <p className="mb-3 text-xs text-muted-foreground">
        All data here is made up (not a real person or certificate).
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {field('name', 'Recipient name')}
        {field('title', 'Course')}
        {field('grade', 'Grade')}
        {field('date', 'Issue date')}
      </div>
      <dl className="mt-4 grid gap-3 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Registered fingerprint (original data)</dt>
          <dd className={mono}>{registered}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Fingerprint of the data you see now</dt>
          <dd className={mono}>{current}</dd>
        </div>
      </dl>
      <p
        role="status"
        className={`mt-4 rounded-lg border px-3 py-2 text-sm font-medium ${
          same
            ? 'border-teal/30 bg-teal-soft text-teal'
            : 'border-destructive/25 bg-red-soft text-destructive'
        }`}
      >
        {same
          ? 'Match: the data is exactly what was registered.'
          : 'Mismatch: the data was changed after it was registered. A verifier would reject it.'}
      </p>
      <div className="mt-3 flex gap-2">
        <Button variant="outline" size="sm" onClick={() => setCur(ORIGINAL)}>
          Restore original
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setReg(cur)}>
          Register the current data instead
        </Button>
      </div>
    </Section>
  );
}

const FLOW = [
  {
    name: 'Wallet',
    text: 'An authorised person approves the action in their wallet (for example MetaMask). The wallet signs a request with a private key that never leaves their device. CertiChain never sees it.',
  },
  {
    name: 'Attestation',
    text: 'CertiChain checks the request against its records and adds its own signature (an attestation). This stops anyone from registering certificates in an institution’s name.',
  },
  {
    name: 'Smart contract',
    text: 'The signed transaction reaches the registry smart contract. The contract checks both signatures and the wallet’s permissions, then stores only fingerprints and a timestamp: never personal data.',
  },
  {
    name: 'Blockchain confirmation',
    text: 'Network validators include the transaction in a block. More blocks on top mean more confirmations, and the record becomes practically impossible to change.',
  },
  {
    name: 'Verification',
    text: 'Anyone can now read the registry and compare a certificate’s fingerprint with the recorded one, without trusting CertiChain’s servers.',
  },
] as const;

/** 3. Transaction flow visualiser. */
export function FlowVisualizer() {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      setStep((s) => {
        if (s >= FLOW.length - 1) {
          setPlaying(false);
          return s;
        }
        return s + 1;
      });
    }, 1800);
    return () => clearInterval(t);
  }, [playing]);
  return (
    <Section
      id="flow"
      title="3. Transaction flow"
      description="How a certificate gets from an institution to a public, checkable record. Step through it or press play."
    >
      <ol className="grid gap-2 sm:grid-cols-5" aria-label="Transaction steps">
        {FLOW.map((f, i) => (
          <li key={f.name}>
            <button
              type="button"
              onClick={() => {
                setPlaying(false);
                setStep(i);
              }}
              aria-current={i === step ? 'step' : undefined}
              className={`w-full rounded-lg border px-2 py-3 text-left text-sm transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${
                i === step ? 'border-teal bg-teal-soft font-medium' : i < step ? 'bg-muted/50' : ''
              }`}
            >
              <span className="block text-xs text-muted-foreground">Step {i + 1}</span>
              {f.name}
            </button>
          </li>
        ))}
      </ol>
      <p className="mt-4 rounded-lg border bg-muted/30 p-3 text-sm" aria-live="polite">
        <strong>{FLOW[step]!.name}.</strong> {FLOW[step]!.text}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setStep((s) => Math.max(0, s - 1))}
          disabled={step === 0}
        >
          Back
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setStep((s) => Math.min(FLOW.length - 1, s + 1))}
          disabled={step === FLOW.length - 1}
        >
          Next
        </Button>
        <Button
          size="sm"
          onClick={() => {
            setStep(0);
            setPlaying(true);
          }}
        >
          Play
        </Button>
      </div>
    </Section>
  );
}

type Stage = 'none' | 'created' | 'issued' | 'revoked';
interface LifeEntry {
  text: string;
  fingerprint: string;
}

/** 4. Certificate lifecycle simulator (records are local and fictional, with real hashing). */
export function LifecycleSimulator() {
  const [stage, setStage] = useState<Stage>('none');
  const [log, setLog] = useState<LifeEntry[]>([]);
  const [verdict, setVerdict] = useState<string | null>(null);
  async function record(text: string, next: Stage) {
    const fingerprint = await sha256Text(`${log.length + 1}|${text}`);
    setLog((l) => [...l, { text, fingerprint }]);
    setStage(next);
    setVerdict(null);
  }
  const verify = () => {
    setVerdict(
      stage === 'issued'
        ? 'Verified: the certificate is registered and has not been revoked.'
        : stage === 'revoked'
          ? 'Revoked: the certificate was registered, but its issuer later revoked it.'
          : stage === 'created'
            ? 'Not registered yet: it exists only at the institution, so a verifier finds nothing.'
            : 'Nothing to verify yet.',
    );
  };
  const steps = useMemo(
    () =>
      [
        [
          'Create',
          stage === 'none',
          () => record('Institution prepares the certificate and its fingerprint', 'created'),
        ],
        [
          'Issue',
          stage === 'created',
          () => record('Fingerprint registered in the (simulated) registry', 'issued'),
        ],
        [
          'Revoke',
          stage === 'issued',
          () => record('Issuer marks the registration as revoked', 'revoked'),
        ],
      ] as const,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stage, log.length],
  );
  return (
    <Section
      id="lifecycle"
      title="4. Certificate lifecycle"
      description="Create, issue, verify and revoke a fictional certificate. Each step is stored in the simulated registry below; the fingerprints are real SHA-256, but no blockchain is involved."
    >
      <div className="flex flex-wrap gap-2">
        {steps.map(([label, enabled, run]) => (
          <Button
            key={label}
            size="sm"
            variant="outline"
            disabled={!enabled}
            onClick={() => void run()}
          >
            {label}
          </Button>
        ))}
        <Button size="sm" onClick={verify}>
          Verify
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setStage('none');
            setLog([]);
            setVerdict(null);
          }}
        >
          Start over
        </Button>
      </div>
      <p className="mt-3 text-sm" aria-live="polite" role="status">
        Current state: <strong>{stage === 'none' ? 'no certificate' : stage}</strong>
        {verdict ? ` · ${verdict}` : ''}
      </p>
      {log.length > 0 && (
        <ol className="mt-3 grid gap-2" aria-label="Simulated registry entries">
          {log.map((e, i) => (
            <li key={e.fingerprint} className="rounded-lg border bg-muted/30 p-3 text-sm">
              <span className="font-medium">
                {i + 1}. {e.text}
              </span>
              <span className={`mt-1 block ${mono} text-muted-foreground`}>{e.fingerprint}</span>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

const PRESETS = [
  ['Single issuance', '155333'],
  ['Revocation', '42430'],
  ['Bulk of 3', '387640'],
  ['Plain transfer', '21000'],
] as const;

/** 5. Gas fee calculator. */
export function GasCalculator() {
  const [gas, setGas] = useState('155333');
  const [price, setPrice] = useState('1');
  const fee = gasFee(gas, price);
  return (
    <Section
      id="gas"
      title="5. Gas fee calculator"
      description="Every blockchain transaction pays a network fee: fee = gas used × gas price. Edit the numbers; the arithmetic is exact. Presets are gas amounts measured on CertiChain’s BSC Testnet demo records (see the live evidence below). Testnet coins have no monetary value."
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">
          Gas used (units)
          <Input inputMode="numeric" value={gas} onChange={(e) => setGas(e.target.value)} />
        </label>
        <label className="grid gap-1 text-sm">
          Gas price (gwei)
          <Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Gas presets">
        {PRESETS.map(([label, value]) => (
          <Button key={label} variant="outline" size="sm" onClick={() => setGas(value)}>
            {label} ({Number(value).toLocaleString('en-GB')})
          </Button>
        ))}
      </div>
      <p className="mt-4 text-sm" role="status" aria-live="polite">
        {fee ? (
          <>
            Fee: <strong data-testid="gas-fee">{fee.native}</strong> BNB-equivalent{' '}
            <span className="text-muted-foreground">({fee.wei.toString()} wei)</span>
          </>
        ) : (
          <span className="text-destructive">
            Enter whole gas units and a non-negative gas price (up to 9 decimals).
          </span>
        )}
      </p>
    </Section>
  );
}
