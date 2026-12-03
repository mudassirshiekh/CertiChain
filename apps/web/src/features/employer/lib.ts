import {
  EMPLOYER_MAX_ITEMS,
  type EmployerBatchResponse,
  type EmployerResult,
  type EmployerStatus,
  testNetworkName,
} from '@certichain/shared';

const networkLabel = (chainId: number) => {
  const test = testNetworkName(chainId);
  return test ? `chain ${chainId} (${test}, test network)` : `chain ${chainId}`;
};

export { EMPLOYER_MAX_ITEMS };

const CODE_RE = /CC-[2-9A-HJKMNP-Z]{4}(?:-[2-9A-HJKMNP-Z]{4}){3}/gi;

/** Every certificate ID found in free text or a CSV file, upper-cased, in order, without duplicates. */
export function extractCodes(text: string): string[] {
  const seen = new Set<string>();
  for (const m of text.matchAll(CODE_RE)) seen.add(m[0].toUpperCase());
  return [...seen];
}

export const STATUS_META: Record<
  EmployerStatus,
  { label: string; tone: 'teal' | 'amber' | 'red' | 'neutral' | 'navy'; meaning: string }
> = {
  VALID: {
    label: 'Valid',
    tone: 'teal',
    meaning: 'Registered on the blockchain, not revoked, not expired.',
  },
  DEMO: {
    label: 'Demo (not real)',
    tone: 'red',
    meaning: 'A sandbox test record. It is not a real credential and must not be relied on.',
  },
  REVOKED: { label: 'Revoked', tone: 'red', meaning: 'The issuer withdrew this credential.' },
  EXPIRED: {
    label: 'Expired',
    tone: 'amber',
    meaning: 'Registered, but its expiry date has passed.',
  },
  MODIFIED: {
    label: 'Modified',
    tone: 'red',
    meaning: 'The PDF does not match the registered original.',
  },
  PENDING: {
    label: 'Pending',
    tone: 'amber',
    meaning: 'Known to CertiChain, not yet confirmed on the blockchain.',
  },
  UNKNOWN: {
    label: 'Unknown',
    tone: 'neutral',
    meaning: 'No matching record. This is not proof of fraud.',
  },
  INCONCLUSIVE: {
    label: 'Inconclusive',
    tone: 'amber',
    meaning: 'Could not be checked right now, or the records disagree. Try again later.',
  },
};

export const STATUS_ORDER = Object.keys(STATUS_META) as EmployerStatus[];

const STANDING_LABEL = {
  VERIFIED: 'Verified institution',
  PENDING: 'Verification pending',
  SUSPENDED: 'Suspended',
  DEMO: 'Unverified demo',
} as const;
export const standingLabel = (s: keyof typeof STANDING_LABEL) => STANDING_LABEL[s];

/** One row as shown and exported: the same fields everywhere so CSV and print agree. */
export function rowOf(r: EmployerResult) {
  return {
    n: r.index + 1,
    label: r.label ?? '',
    certificateId: r.code ?? r.inputCode ?? '',
    status: STATUS_META[r.status].label,
    pdfChecked: r.pdfProvided
      ? r.pdfMatched
        ? 'Matches original'
        : 'Not matched'
      : 'Not provided',
    institution: r.institution?.name ?? '',
    standing: r.institution ? STANDING_LABEL[r.institution.standing] : '',
    demo: r.analysis?.demo ? 'Yes' : 'No',
    network: r.chain ? networkLabel(r.chain.chainId) : '',
    registry: r.chain?.registryAddress ?? '',
    issueTx: r.chain?.issueTxHash ?? '',
    revokeTx: r.chain?.revokeTxHash ?? '',
    note: r.error ?? r.analysis?.headline ?? '',
  };
}

/** Spreadsheet formula characters are neutralised so a hostile label cannot run as a formula. */
const cell = (v: string | number) => {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replaceAll('"', '""')}"`;
};

export function resultsToCsv(batch: EmployerBatchResponse, rows: EmployerResult[]): string {
  const header = [
    '#',
    'Label',
    'Certificate ID',
    'Status',
    'PDF check',
    'Institution',
    'Institution standing',
    'Demo record',
    'Network',
    'Registry address',
    'Issue transaction',
    'Revocation transaction',
    'Note',
  ];
  const lines = rows.map((r) => Object.values(rowOf(r)).map(cell).join(','));
  return [
    `# CertiChain verification results. Generated ${batch.generatedAt}. Evidence summary only, not a legal determination.`,
    header.map(cell).join(','),
    ...lines,
  ].join('\r\n');
}

export function filterResults(
  results: EmployerResult[],
  status: EmployerStatus | 'ALL',
  query: string,
): EmployerResult[] {
  const q = query.trim().toLowerCase();
  return results.filter((r) => {
    if (status !== 'ALL' && r.status !== status) return false;
    if (!q) return true;
    const row = rowOf(r);
    return [row.label, row.certificateId, row.institution, row.status]
      .join(' ')
      .toLowerCase()
      .includes(q);
  });
}
