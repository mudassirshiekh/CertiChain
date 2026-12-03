import { CircleHelp, ExternalLink, FileCheck2, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { HashValue } from '@/components/controls';
import { DetailItem } from '@/components/page';
import type { ChainSettings, OnchainRecord } from '@/lib/chain';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { TestNetworkNotice } from './TestNetworkNotice';
import { authenticityText, type Classification, type ServerEvidence, type Verdict } from './trust';

type Tone = 'valid' | 'warning' | 'revoked' | 'invalid' | 'unknown';

export function ResultCard({
  tone,
  icon,
  title,
  children,
}: {
  tone: Tone;
  icon: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  const styles: Record<Tone, string> = {
    valid: 'border-teal-ink/25 bg-teal-soft',
    warning: 'border-amber-ink/30 bg-amber-soft',
    revoked: 'border-destructive/25 bg-red-soft',
    invalid: 'border-destructive/25 bg-red-soft',
    unknown: 'border-border bg-muted/50',
  };
  return (
    <div role="status" aria-live="polite" className={cn('rounded-xl border p-5', styles[tone])}>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 shrink-0">{icon}</span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
          {children && <div className="mt-2 text-sm text-muted-foreground">{children}</div>}
        </div>
      </div>
    </div>
  );
}

function RecordDetails({
  record,
  settings,
  genuine,
}: {
  record: OnchainRecord;
  settings: ChainSettings;
  genuine: boolean;
}) {
  return (
    <dl className="mt-4 grid grid-cols-1 gap-4 rounded-lg border bg-card p-4 sm:grid-cols-2">
      <DetailItem label="Recorded on-chain">
        {formatDateTime(record.issuedAt.toISOString())}
      </DetailItem>
      <DetailItem label="Status">
        {record.revokedAt
          ? `Revoked ${formatDateTime(record.revokedAt.toISOString())}`
          : genuine
            ? 'Active'
            : 'Not revoked on-chain'}
      </DetailItem>
      <DetailItem label="Issuer ID">
        <HashValue value={record.issuerId} label="issuer ID" />
      </DetailItem>
      <DetailItem label="PDF fingerprint">
        <HashValue value={record.fileHash} label="PDF fingerprint" />
      </DetailItem>
      <DetailItem label="Registry contract" className="sm:col-span-2">
        <span className="flex max-w-full min-w-0 flex-wrap items-center gap-2">
          <HashValue value={settings.registryAddress} label="contract address" />
          {settings.explorerUrl && (
            <a
              href={`${settings.explorerUrl}/address/${settings.registryAddress}`}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 text-xs text-foreground underline-offset-4 hover:underline"
            >
              View on block explorer <ExternalLink className="size-3" />
            </a>
          )}
        </span>
      </DetailItem>
    </dl>
  );
}

/** Sandbox (Demo Mode) warning, from the server's answer or from the registry holding the record. */
export function SandboxNotice({ sandbox }: { sandbox: Classification['sandbox'] }) {
  if (!sandbox) return null;
  return (
    <p
      role="alert"
      className="mt-3 rounded-lg border border-destructive/25 bg-red-soft px-3 py-2 text-sm font-medium text-destructive"
    >
      {sandbox === 'server'
        ? 'Demo record: issued by an unverified sandbox institution. This is test data, not a real credential.'
        : 'Demo warning: this record is on a secondary registry used for sandbox (Demo Mode) and historical test records. Treat it as test data, not a real credential, unless CertiChain’s server confirms otherwise.'}
    </p>
  );
}

/** Integrity (what the blockchain proves) and authenticity (who stands behind it), kept apart. */
export function TrustRows({
  integrity,
  authenticity,
}: {
  integrity: string;
  authenticity: string;
}) {
  return (
    <dl className="mt-3 grid grid-cols-1 gap-2 rounded-lg border bg-card p-3">
      <DetailItem label="Cryptographic integrity">{integrity}</DetailItem>
      <DetailItem label="Institutional authenticity">{authenticity}</DetailItem>
    </dl>
  );
}

const ID_TITLES: Record<Verdict, string> = {
  genuine: 'Registered and not revoked',
  revoked: 'This certificate has been revoked',
  demo: 'Demo record — not a genuine credential',
  checking: 'Blockchain record found, checking authenticity…',
  unconfirmed: 'Blockchain record found, authenticity not confirmed',
  expired: 'This certificate has expired',
  untrusted: 'Blockchain record found, institution not currently verified',
};

const FILE_TITLES: Record<Verdict, string> = {
  genuine: 'Authentic and unmodified',
  revoked: 'File matches a revoked blockchain record',
  demo: 'Demo record — not a genuine credential',
  checking: 'File matches a blockchain record, checking authenticity…',
  unconfirmed: 'File matches a blockchain record, authenticity not confirmed',
  expired: 'File matches, but the certificate has expired',
  untrusted: 'File matches a blockchain record, institution not currently verified',
};

const LOOK: Record<Verdict, { tone: Tone; icon: 'good' | 'alert' | 'warn' | 'help' }> = {
  genuine: { tone: 'valid', icon: 'good' },
  revoked: { tone: 'revoked', icon: 'alert' },
  demo: { tone: 'warning', icon: 'warn' },
  checking: { tone: 'unknown', icon: 'help' },
  unconfirmed: { tone: 'unknown', icon: 'help' },
  expired: { tone: 'warning', icon: 'warn' },
  untrusted: { tone: 'warning', icon: 'warn' },
};

/** The result for a record that was found on a registry, by certificate ID or by PDF fingerprint. */
export function RecordVerdict({
  subject,
  record,
  settings,
  classification: c,
  server,
}: {
  subject: { kind: 'id'; code: string } | { kind: 'file'; name: string };
  record: OnchainRecord;
  settings: ChainSettings;
  classification: Classification;
  server: ServerEvidence;
}) {
  const { verdict } = c;
  const file = subject.kind === 'file';
  const genuine = verdict === 'genuine';
  const verifiedIssuer = !c.sandbox && c.matched?.institutionStanding === 'VERIFIED';
  const title =
    verdict === 'revoked' && file && verifiedIssuer
      ? 'Authentic file, but the certificate was revoked'
      : (file ? FILE_TITLES : ID_TITLES)[verdict];
  const { tone, icon } = LOOK[verdict];
  const Good = file ? FileCheck2 : ShieldCheck;
  const recorded = formatDateTime(record.issuedAt.toISOString());
  const name = (
    <span className={cn('text-foreground', file ? 'font-medium' : 'font-mono')}>
      {subject.kind === 'file' ? subject.name : subject.code}
    </span>
  );

  let text: ReactNode;
  if (verdict === 'revoked') {
    const when = record.revokedAt ? formatDateTime(record.revokedAt.toISOString()) : null;
    text = !when ? (
      <p>CertiChain reports this certificate as revoked. It should not be relied on.</p>
    ) : verifiedIssuer ? (
      <p>
        {file ? 'The PDF is unmodified, but' : 'It was genuinely issued, but'} the institution
        revoked {file ? 'this certificate' : 'it'} on {when}. It should no longer be relied on.
      </p>
    ) : (
      <p>This record was revoked on {when}. It should not be relied on.</p>
    );
  } else if (genuine) {
    text = file ? (
      <p>
        {name} exactly matches a certificate anchored on the blockchain on {recorded}, and it has
        not been revoked.
      </p>
    ) : (
      <p>
        {name} was anchored on the blockchain on {recorded} and has not been revoked. To confirm a
        PDF copy has not been altered, check the file too.
      </p>
    );
  } else {
    text = (
      <p>
        {name} {file ? 'exactly matches' : 'has'} a blockchain record dated {recorded}. Do not
        accept it as a genuine credential: a blockchain record alone does not show who issued it.
      </p>
    );
  }

  return (
    <ResultCard
      tone={tone}
      title={title}
      icon={
        icon === 'good' ? (
          <Good className="size-5 text-teal" />
        ) : icon === 'alert' ? (
          <ShieldAlert className="size-5 text-destructive" />
        ) : icon === 'warn' ? (
          <ShieldAlert className="size-5 text-amber-ink" />
        ) : (
          <CircleHelp className="size-5 text-muted-foreground" />
        )
      }
    >
      {text}
      <TestNetworkNotice chainId={settings.chainId} className="mt-3" />
      <TrustRows
        integrity={
          file
            ? 'Passed: this file’s fingerprint exactly matches the blockchain record.'
            : 'Record found: this ID is registered on the blockchain. No file was checked; upload the PDF to compare it.'
        }
        authenticity={authenticityText(c, server)}
      />
      {genuine && (
        <p className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-teal-ink/30 bg-card px-3 py-1 text-xs font-medium text-foreground">
          <ShieldCheck className="size-3.5 text-teal" aria-hidden /> Verified institution
        </p>
      )}
      <RecordDetails record={record} settings={settings} genuine={genuine} />
      <SandboxNotice sandbox={c.sandbox} />
    </ResultCard>
  );
}
