import type { LabExample } from '@certichain/shared';
import { env } from '../../config/env';
import { prisma } from '../../db/prisma';

/**
 * Real demo certificates for the public Blockchain Lab: anchored records of Demo institutions only
 * (sandbox data that is already publicly verifiable), newest first, one revoked plus up to three
 * issued so the lab can show both outcomes. Only the ID code, status and chain are returned; the
 * lab then reads each one live through the public proof and timeline endpoints. Empty when Demo
 * Mode is off, so a production deployment never advertises certificates.
 */
export async function labExamples(): Promise<LabExample[]> {
  if (!env.DEMO_MODE_ENABLED) return [];
  const rows = await prisma.certificate.findMany({
    where: {
      institution: { isDemo: true },
      anchoredAt: { not: null },
      status: { in: ['ISSUED', 'REVOKED'] },
    },
    orderBy: { anchoredAt: 'desc' },
    take: 40,
    select: { code: true, status: true, chainId: true, institution: { select: { name: true } } },
  });
  const pick = (status: 'ISSUED' | 'REVOKED', n: number) =>
    rows.filter((r) => r.status === status).slice(0, n);
  return [...pick('ISSUED', 3), ...pick('REVOKED', 1)].map((r) => ({
    code: r.code,
    status: r.status as 'ISSUED' | 'REVOKED',
    chainId: r.chainId,
    institutionName: r.institution.name,
  }));
}
