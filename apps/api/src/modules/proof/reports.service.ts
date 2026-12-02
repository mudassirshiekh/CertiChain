import type { SuspiciousReportResult } from '@certichain/shared';
import { prisma } from '../../db/prisma';
import { hashReportSubject, hashVerifierIp } from '../../lib/privacy';

const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * A verifier reports a certificate or PDF that looks wrong. Nothing identifying is kept: the subject
 * (ID or PDF fingerprint) and the reporter's address are stored only as keyed hashes, so repeats are
 * recognised without knowing who or what. The report is linked to a certificate only when it names an
 * anchored one, which is what lets its own institution (and nobody else) see the count.
 */
export async function submitSuspiciousReport(
  input: { code?: string; fileHash?: string; reason: string; note?: string },
  ip: string | undefined,
): Promise<SuspiciousReportResult> {
  const subject = (input.code ?? input.fileHash)!;
  const subjectHash = hashReportSubject(subject);
  const reporterHash = hashVerifierIp(ip) ?? hashReportSubject('unknown-reporter');
  const recent = await prisma.suspiciousReport.findFirst({
    where: {
      subjectHash,
      reporterHash,
      createdAt: { gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) },
    },
    select: { id: true },
  });
  if (recent) return { received: true, duplicate: true };

  const cert = await prisma.certificate.findFirst({
    where: input.code ? { code: input.code } : { fileHash: input.fileHash!.toLowerCase() },
    select: { id: true, institutionId: true, anchoredAt: true },
  });
  const linked = cert && cert.anchoredAt !== null ? cert : null;
  await prisma.suspiciousReport.create({
    data: {
      subjectHash,
      reporterHash,
      reason: input.reason,
      note: input.note || null,
      certificateId: linked?.id ?? null,
      institutionId: linked?.institutionId ?? null,
    },
  });
  return { received: true, duplicate: false };
}

/** What an institution may see about reports on its own certificate: counts and reasons only. */
export async function reportsForCertificate(institutionId: string, certificateId: string) {
  const rows = await prisma.suspiciousReport.findMany({
    where: { certificateId, institutionId },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: { reason: true, note: true, createdAt: true, reporterHash: true },
  });
  return {
    total: rows.length,
    distinctReporters: new Set(rows.map((r) => r.reporterHash)).size,
    latest: rows
      .slice(0, 10)
      .map((r) => ({ reason: r.reason, note: r.note, createdAt: r.createdAt })),
  };
}
