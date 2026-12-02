import { env } from '../config/env';
import { prisma } from '../db/prisma';
import type { TemplateLayout } from '../generated/prisma/enums';
import { refreshBatchStatus } from '../modules/batches/batches.service';
import { renderSource } from '../modules/templates/templates.service';
import {
  issuingInstitutionSelect,
  queueBlockchainJob,
  renderDocument,
} from '../modules/certificates/issuance';

/**
 * Generates PDFs for confirmed bulk certificates, one chunk of a batch at a time, and queues
 * one ISSUE_BATCH anchoring job per chunk. Returns the number of certificates processed.
 */
export async function generatePendingDocuments(chunkSize = env.CHAIN_BATCH_SIZE): Promise<number> {
  const next = await prisma.certificate.findFirst({
    where: { fileHash: null, status: 'PENDING', batchId: { not: null } },
    orderBy: { createdAt: 'asc' },
    select: { batchId: true },
  });
  if (!next?.batchId) return 0;
  const batchId = next.batchId;

  const certificates = await prisma.certificate.findMany({
    where: { batchId, fileHash: null, status: 'PENDING' },
    orderBy: { batchRowNumber: 'asc' },
    take: chunkSize,
    include: {
      template: { select: { layout: true, config: true, design: true } },
      institution: { select: issuingInstitutionSelect },
    },
  });

  const rendered: { id: string; pdf: Buffer; fileHash: string }[] = [];
  for (const c of certificates) {
    const { pdf, fileHash } = await renderDocument(
      c.institution,
      renderSource(c.templateSnapshot, {
        layout: c.template.layout as TemplateLayout,
        config: c.template.config,
        design: c.template.design,
      }),
      c,
    );
    rendered.push({ id: c.id, pdf, fileHash });
  }

  await prisma.$transaction(async (tx) => {
    const ready: string[] = [];
    for (const r of rendered) {
      // Skip anything revoked (or finalized) while we were rendering
      const { count } = await tx.certificate.updateMany({
        where: { id: r.id, fileHash: null, status: 'PENDING' },
        data: { fileHash: r.fileHash },
      });
      if (count !== 1) continue;
      await tx.certificateFile.create({
        data: { certificateId: r.id, content: new Uint8Array(r.pdf), sizeBytes: r.pdf.length },
      });
      ready.push(r.id);
    }
    if (ready.length) await queueBlockchainJob(tx, 'ISSUE_BATCH', ready);
    await refreshBatchStatus(tx, batchId);
  });

  return certificates.length;
}
