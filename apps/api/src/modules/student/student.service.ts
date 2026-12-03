import { testNetworkName } from '@certichain/shared';
import type {
  StudentCertificate,
  StudentCertificateQuery,
  StudentCertificateState,
  StudentSummary,
} from '@certichain/shared';
import type { Request } from 'express';
import { chainIdForTarget } from '../../blockchain/registries';
import { prisma } from '../../db/prisma';
import type { Prisma } from '../../generated/prisma/client';
import { toDateOnly, todayDate } from '../../lib/dates';
import { standingOf } from '../institutions/profile.service';
import { notFound } from '../../lib/errors';
import { paginate } from '../../lib/http';
import { verifyUrl } from '../../pdf/render';
import { getAuth } from '../../middleware/auth';
import { getCertificatePdf } from '../certificates/certificates.service';

/**
 * Everything a student sees is scoped to the recipient records bound to THEIR account by a claim.
 * Each query filters on `recipient.userId = me`; a certificate id from anyone else's wallet is
 * simply "not found". Internal data (issuer staff, audit trail, jobs, other recipients) is never
 * selected.
 */
const select = {
  id: true,
  code: true,
  title: true,
  recipientName: true,
  description: true,
  grade: true,
  issueDate: true,
  expiryDate: true,
  status: true,
  fileHash: true,
  anchoredAt: true,
  chainId: true,
  revokedAt: true,
  institution: {
    select: {
      id: true,
      name: true,
      isDemo: true,
      status: true,
      onchainSuspended: true,
      slug: true,
      publicProfileEnabled: true,
      registryTarget: true,
    },
  },
} satisfies Prisma.CertificateSelect;
type Row = Prisma.CertificateGetPayload<{ select: typeof select }>;

const mine = (userId: string): Prisma.CertificateWhereInput => ({ recipient: { userId } });

function stateOf(row: Pick<Row, 'status' | 'expiryDate'>): StudentCertificateState {
  if (row.status === 'REVOKED') return 'revoked';
  if (row.status !== 'ISSUED') return 'pending';
  return row.expiryDate !== null && row.expiryDate < todayDate() ? 'expired' : 'active';
}

function present(row: Row): StudentCertificate {
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    recipientName: row.recipientName,
    description: row.description,
    grade: row.grade,
    issueDate: toDateOnly(row.issueDate),
    expiryDate: row.expiryDate ? toDateOnly(row.expiryDate) : null,
    state: stateOf(row),
    institution: {
      id: row.institution.id,
      name: row.institution.name,
      demo: row.institution.isDemo,
      verified: standingOf(row.institution) === 'VERIFIED',
      profileSlug: row.institution.publicProfileEnabled ? row.institution.slug : null,
    },
    testNetwork: testNetworkName(row.chainId ?? chainIdForTarget(row.institution.registryTarget)),
    verifyUrl: verifyUrl(row.code),
    pdfReady: row.fileHash !== null,
    anchored: row.anchoredAt !== null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
  };
}

const stateWhere = (state: StudentCertificateState): Prisma.CertificateWhereInput => {
  const today = todayDate();
  switch (state) {
    case 'revoked':
      return { status: 'REVOKED' };
    case 'pending':
      return { status: { in: ['PENDING', 'FAILED'] } };
    case 'expired':
      return { status: 'ISSUED', expiryDate: { lt: today } };
    case 'active':
      return { status: 'ISSUED', OR: [{ expiryDate: null }, { expiryDate: { gte: today } }] };
  }
};

export async function studentSummary(req: Request): Promise<StudentSummary> {
  const userId = getAuth(req).user.id;
  const base = mine(userId);
  const count = (state?: StudentCertificateState) =>
    prisma.certificate.count({ where: state ? { AND: [base, stateWhere(state)] } : base });
  const [total, active, revoked, expired, pending, institutions] = await Promise.all([
    count(),
    count('active'),
    count('revoked'),
    count('expired'),
    count('pending'),
    prisma.institution.findMany({
      where: { recipients: { some: { userId } } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
  ]);
  return { total, active, revoked, expired, pending, institutions };
}

export async function listStudentCertificates(q: StudentCertificateQuery, req: Request) {
  const userId = getAuth(req).user.id;
  const and: Prisma.CertificateWhereInput[] = [mine(userId)];
  if (q.status) and.push(stateWhere(q.status));
  if (q.institutionId) and.push({ institutionId: q.institutionId });
  if (q.search) {
    and.push({
      OR: [
        { title: { contains: q.search, mode: 'insensitive' } },
        { code: { contains: q.search.toUpperCase() } },
        { institution: { name: { contains: q.search, mode: 'insensitive' } } },
      ],
    });
  }
  const where = { AND: and };
  const [total, rows] = await Promise.all([
    prisma.certificate.count({ where }),
    prisma.certificate.findMany({
      where,
      select,
      orderBy: { issueDate: 'desc' },
      ...paginate(q.page, q.pageSize),
    }),
  ]);
  return { data: rows.map(present), page: q.page, pageSize: q.pageSize, total };
}

async function findMine(id: string, req: Request) {
  const row = await prisma.certificate.findFirst({
    where: { AND: [{ id }, mine(getAuth(req).user.id)] },
    select: { ...select, institutionId: true },
  });
  if (!row) throw notFound('Certificate not found');
  return row;
}

export async function getStudentCertificate(id: string, req: Request) {
  return present(await findMine(id, req));
}

/** The PDF is only released for a certificate bound to the caller's own account. */
export async function getStudentPdf(id: string, req: Request) {
  const row = await findMine(id, req);
  return getCertificatePdf(row.institutionId, row.id);
}
