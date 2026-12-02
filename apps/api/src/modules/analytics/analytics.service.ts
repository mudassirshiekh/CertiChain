import { getChain, type Analytics, type AnalyticsQuery, type CountPoint } from '@certichain/shared';
import { prisma } from '../../db/prisma';
import { Prisma } from '../../generated/prisma/client';
import { todayDate } from '../../lib/dates';

const DAY = 86_400_000;
const MAX_DAILY_POINTS = 366;
const TOP = 10;

const startOf = (d: string) => new Date(`${d}T00:00:00.000Z`);
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** [from, to) as dates; either end may be open */
function bounds(q: AnalyticsQuery) {
  return {
    from: q.from ? startOf(q.from) : null,
    to: q.to ? new Date(startOf(q.to).getTime() + DAY) : null,
  };
}

const rangeSql = (col: Prisma.Sql, b: ReturnType<typeof bounds>) =>
  Prisma.sql`${b.from ? Prisma.sql`AND ${col} >= ${b.from}` : Prisma.empty} ${
    b.to ? Prisma.sql`AND ${col} < ${b.to}` : Prisma.empty
  }`;

const rangeWhere = (b: ReturnType<typeof bounds>): { gte?: Date; lt?: Date } | undefined =>
  b.from || b.to ? { ...(b.from && { gte: b.from }), ...(b.to && { lt: b.to }) } : undefined;

/** Zero-filled daily points between two days (inclusive) */
function fillDaily(rows: Map<string, number>, from: Date, to: Date): CountPoint[] {
  const out: CountPoint[] = [];
  for (let t = from.getTime(); t <= to.getTime(); t += DAY) {
    const k = isoDay(new Date(t));
    out.push({ period: k, count: rows.get(k) ?? 0 });
  }
  return out;
}

function topWithOther(rows: { label: string; count: number }[]) {
  const sorted = [...rows].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const head = sorted.slice(0, TOP);
  const rest = sorted.slice(TOP).reduce((n, r) => n + r.count, 0);
  return rest > 0 ? [...head, { label: 'Other', count: rest }] : head;
}

interface Dated {
  d: Date;
  n: bigint;
}

export async function getAnalytics(institutionId: string, q: AnalyticsQuery): Promise<Analytics> {
  const b = bounds(q);
  const created = rangeWhere(b);
  const certWhere: Prisma.CertificateWhereInput = {
    institutionId,
    ...(created && { createdAt: created }),
  };
  const today = todayDate();

  const institution = await prisma.institution.findUniqueOrThrow({
    where: { id: institutionId },
    select: { isDemo: true },
  });

  const [
    total,
    anchored,
    revoked,
    pending,
    failed,
    expired,
    byTitle,
    byTemplateRaw,
    dailyRows,
    monthlyRows,
  ] = await Promise.all([
    prisma.certificate.count({ where: certWhere }),
    prisma.certificate.count({ where: { ...certWhere, txHash: { not: null } } }),
    prisma.certificate.count({ where: { ...certWhere, status: 'REVOKED' } }),
    prisma.certificate.count({ where: { ...certWhere, status: 'PENDING' } }),
    prisma.certificate.count({ where: { ...certWhere, status: 'FAILED' } }),
    prisma.certificate.count({
      where: { ...certWhere, status: 'ISSUED', expiryDate: { lt: today } },
    }),
    prisma.certificate.groupBy({ by: ['title'], where: certWhere, _count: { _all: true } }),
    prisma.certificate.groupBy({ by: ['templateId'], where: certWhere, _count: { _all: true } }),
    prisma.$queryRaw<Dated[]>`
      SELECT date_trunc('day', created_at) AS d, COUNT(*)::bigint AS n
      FROM certificates WHERE institution_id = ${institutionId}::uuid ${rangeSql(Prisma.sql`created_at`, b)}
      GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<Dated[]>`
      SELECT date_trunc('month', created_at) AS d, COUNT(*)::bigint AS n
      FROM certificates WHERE institution_id = ${institutionId}::uuid ${rangeSql(Prisma.sql`created_at`, b)}
      GROUP BY 1 ORDER BY 1`,
  ]);

  const templates = await prisma.template.findMany({
    // Built-in templates belong to no institution; a certificate always keeps its own template reference
    where: { id: { in: byTemplateRaw.map((r) => r.templateId) } },
    select: { id: true, name: true },
  });
  const tname = new Map(templates.map((t) => [t.id, t.name]));

  // Daily window: the requested range (clamped), or the span of the data when open-ended
  const dayKeys = dailyRows.map((r) => r.d);
  const lastData = dayKeys.at(-1);
  const firstData = dayKeys[0];
  const endDay = b.to ? new Date(b.to.getTime() - DAY) : (lastData ?? startOf(isoDay(new Date())));
  const startDay = b.from ?? firstData ?? endDay;
  const clampedStart = new Date(
    Math.max(startDay.getTime(), endDay.getTime() - (MAX_DAILY_POINTS - 1) * DAY),
  );
  const dailyMap = new Map(dailyRows.map((r) => [isoDay(r.d), Number(r.n)]));
  const issuanceDaily = fillDaily(dailyMap, clampedStart, endDay);
  const issuanceMonthly = monthlyRows.map((r) => ({
    period: isoDay(r.d).slice(0, 7),
    count: Number(r.n),
  }));

  // Verification activity: only events tied to one of this institution's certificates
  const vWhere: Prisma.VerificationEventWhereInput = {
    certificate: { institutionId },
    ...(rangeWhere(b) && { createdAt: rangeWhere(b) }),
  };
  const [vMethod, vResult, vDailyRows] = await Promise.all([
    prisma.verificationEvent.groupBy({ by: ['method'], where: vWhere, _count: { _all: true } }),
    prisma.verificationEvent.groupBy({ by: ['result'], where: vWhere, _count: { _all: true } }),
    prisma.$queryRaw<Dated[]>`
      SELECT date_trunc('day', v.created_at) AS d, COUNT(*)::bigint AS n
      FROM verification_events v JOIN certificates c ON c.id = v.certificate_id
      WHERE c.institution_id = ${institutionId}::uuid ${rangeSql(Prisma.sql`v.created_at`, b)}
      GROUP BY 1 ORDER BY 1`,
  ]);
  const byMethod = { ID: 0, QR: 0, UPLOAD: 0 };
  for (const r of vMethod) byMethod[r.method] = r._count._all;
  const vDaily = fillDaily(
    new Map(vDailyRows.map((r) => [isoDay(r.d), Number(r.n)])),
    clampedStart,
    endDay,
  );

  // Claims
  const created2 = rangeWhere(b);
  const [recipients, withCerts, claimed, invites] = await Promise.all([
    prisma.recipient.count({ where: { institutionId } }),
    prisma.recipient.count({ where: { institutionId, certificates: { some: {} } } }),
    prisma.recipient.count({ where: { institutionId, userId: { not: null } } }),
    prisma.claimInvitation.findMany({
      where: { institutionId, ...(created2 && { createdAt: created2 }) },
      select: { usedAt: true, invalidatedAt: true, expiresAt: true },
    }),
  ]);
  const now = new Date();
  const invitations = { sent: invites.length, used: 0, pending: 0, expired: 0, cancelled: 0 };
  for (const i of invites) {
    if (i.usedAt) invitations.used++;
    else if (i.invalidatedAt) invitations.cancelled++;
    else if (i.expiresAt < now) invitations.expired++;
    else invitations.pending++;
  }

  // Blockchain: distinct transactions (a batch transaction anchors many certificates but is one tx)
  const issueTx = await prisma.$queryRaw<{ chain_id: number; tx_hash: string; certs: bigint }[]>`
    SELECT chain_id, lower(tx_hash) AS tx_hash, COUNT(*)::bigint AS certs FROM certificates
    WHERE institution_id = ${institutionId}::uuid AND tx_hash IS NOT NULL AND chain_id IS NOT NULL
    ${rangeSql(Prisma.sql`anchored_at`, b)} GROUP BY 1, 2`;
  const revokeTx = await prisma.$queryRaw<{ chain_id: number; tx_hash: string }[]>`
    SELECT DISTINCT chain_id, lower(revoke_tx_hash) AS tx_hash FROM certificates
    WHERE institution_id = ${institutionId}::uuid AND revoke_tx_hash IS NOT NULL AND chain_id IS NOT NULL
    ${rangeSql(Prisma.sql`revoke_confirmed_at`, b)}`;
  const all = new Map<string, { chainId: number; txHash: string }>();
  for (const t of [...issueTx, ...revokeTx]) {
    all.set(`${t.chain_id}:${t.tx_hash}`, { chainId: t.chain_id, txHash: t.tx_hash });
  }
  const fees = all.size
    ? await prisma.chainTxFee.findMany({
        where: { OR: [...all.values()].map((t) => ({ chainId: t.chainId, txHash: t.txHash })) },
      })
    : [];
  const feeOf = new Map(fees.map((f) => [`${f.chainId}:${f.txHash}`, f]));
  const perChain = new Map<number, { tx: number; recorded: number; gas: bigint; fee: bigint }>();
  for (const [key, t] of all) {
    const row = perChain.get(t.chainId) ?? { tx: 0, recorded: 0, gas: 0n, fee: 0n };
    row.tx++;
    const f = feeOf.get(key);
    if (f) {
      row.recorded++;
      row.gas += f.gasUsed;
      row.fee += f.feeWei;
    }
    perChain.set(t.chainId, row);
  }
  const certsAnchoredByTx = issueTx.reduce((n, t) => n + Number(t.certs), 0);

  return {
    range: { from: q.from ?? null, to: q.to ?? null },
    isDemo: institution.isDemo,
    generatedAt: new Date().toISOString(),
    sources: {
      database:
        'Counts come from this platform’s database records, filtered by the dates the records were created.',
      blockchain:
        'Transaction hashes are the ones this platform recorded when it anchored or revoked certificates. Nothing here was re-read from the chain just now; use a certificate’s proof page for live blockchain evidence.',
    },
    totals: {
      total,
      anchored,
      active: Math.max(total - revoked - pending - failed - expired, 0),
      revoked,
      expired,
      pending,
      failed,
    },
    issuance: { daily: issuanceDaily, monthly: issuanceMonthly },
    byCourse: topWithOther(byTitle.map((r) => ({ label: r.title, count: r._count._all }))),
    byTemplate: topWithOther(
      byTemplateRaw.map((r) => ({
        label: tname.get(r.templateId) ?? 'Deleted template',
        count: r._count._all,
      })),
    ),
    verification: {
      total: vMethod.reduce((n, r) => n + r._count._all, 0),
      byMethod,
      byResult: Object.fromEntries(vResult.map((r) => [r.result, r._count._all])),
      daily: vDaily,
      note: 'Only checks of certificates issued by your institution are counted. Searches for an unknown ID cannot be tied to any institution and are not included. Counts are lookups, not unique people.',
    },
    claims: {
      recipients,
      recipientsWithCertificates: withCerts,
      claimedRecipients: claimed,
      claimRate: withCerts > 0 ? claimed / withCerts : null,
      invitations,
    },
    blockchain: {
      issueTransactions: issueTx.length,
      revokeTransactions: revokeTx.length,
      totalTransactions: all.size,
      certificatesAnchored: certsAnchoredByTx,
      certificatesPerTransaction: issueTx.length > 0 ? certsAnchoredByTx / issueTx.length : null,
      fees: [...perChain.entries()].map(([chainId, r]) => {
        const chain = getChain(chainId);
        return {
          chainId,
          chainName: chain?.name ?? `Chain ${chainId}`,
          symbol: chain?.nativeCurrency.symbol ?? 'ETH',
          testnet: chain?.testnet ?? true,
          transactions: r.tx,
          withRecordedFee: r.recorded,
          gasUsed: r.gas.toString(),
          feeWei: r.fee.toString(),
        };
      }),
      feeNote:
        'Fees are the actual cost read from each transaction receipt when it was confirmed, counted once per transaction even when it anchored a whole batch. Transactions confirmed before fee recording existed, or whose receipt could not be read, have no recorded fee and are not estimated.',
    },
  };
}

const BOM = String.fromCharCode(0xfeff);

const esc = (v: string | number) => {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // spreadsheet formula injection
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function analyticsCsv(a: Analytics): string {
  const rows: (string | number)[][] = [['section', 'metric', 'value']];
  const add = (section: string, metric: string, value: string | number) =>
    rows.push([section, metric, value]);
  add('range', 'from', a.range.from ?? 'all time');
  add('range', 'to', a.range.to ?? 'all time');
  add('range', 'source', 'Database records; not re-read from the blockchain');
  for (const [k, v] of Object.entries(a.totals)) add('totals', k, v);
  for (const p of a.issuance.daily) add('issuance_daily', p.period, p.count);
  for (const p of a.issuance.monthly) add('issuance_monthly', p.period, p.count);
  for (const r of a.byCourse) add('by_course', r.label, r.count);
  for (const r of a.byTemplate) add('by_template', r.label, r.count);
  add('verification', 'total', a.verification.total);
  for (const [k, v] of Object.entries(a.verification.byMethod)) add('verification_method', k, v);
  for (const [k, v] of Object.entries(a.verification.byResult)) add('verification_result', k, v);
  for (const p of a.verification.daily) add('verification_daily', p.period, p.count);
  add('claims', 'recipients', a.claims.recipients);
  add('claims', 'recipients_with_certificates', a.claims.recipientsWithCertificates);
  add('claims', 'claimed_recipients', a.claims.claimedRecipients);
  add('claims', 'claim_rate', a.claims.claimRate === null ? 'n/a' : a.claims.claimRate.toFixed(4));
  for (const [k, v] of Object.entries(a.claims.invitations)) add('claim_invitations', k, v);
  add('blockchain', 'issue_transactions', a.blockchain.issueTransactions);
  add('blockchain', 'revoke_transactions', a.blockchain.revokeTransactions);
  add('blockchain', 'total_transactions', a.blockchain.totalTransactions);
  add('blockchain', 'certificates_anchored', a.blockchain.certificatesAnchored);
  for (const f of a.blockchain.fees) {
    add('fees', `${f.chainName} transactions`, f.transactions);
    add('fees', `${f.chainName} transactions with recorded fee`, f.withRecordedFee);
    add('fees', `${f.chainName} gas used`, f.gasUsed);
    add('fees', `${f.chainName} fee (wei)`, f.feeWei);
  }
  return `${BOM}${rows.map((r) => r.map(esc).join(',')).join('\r\n')}\r\n`;
}
