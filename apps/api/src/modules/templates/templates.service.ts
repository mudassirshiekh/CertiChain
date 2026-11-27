import {
  templateConfigSchema,
  type CreateTemplateInput,
  type UpdateTemplateInput,
} from '@certichain/shared';
import type { Request } from 'express';
import { prisma, type Db } from '../../db/prisma';
import type { Prisma } from '../../generated/prisma/client';
import { conflict, forbidden, notFound } from '../../lib/errors';
import { renderCertificatePdf } from '../../pdf/render';
import { recordAudit } from '../audit/audit.service';

export const templateSelect = {
  id: true,
  institutionId: true,
  name: true,
  layout: true,
  config: true,
  isDefault: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.TemplateSelect;

type TemplateRow = Prisma.TemplateGetPayload<{ select: typeof templateSelect }>;

const serialize = (t: TemplateRow, defaultId: string | null) => ({
  ...t,
  isSystem: t.institutionId === null,
  isDefault: t.id === defaultId,
});

/** Templates an institution may use: its own plus the built-in system templates. */
const visibleTo = (institutionId: string): Prisma.TemplateWhereInput => ({
  OR: [{ institutionId }, { institutionId: null }],
});

/** The institution's default template, falling back to the system default. */
export async function resolveDefaultTemplate(db: Db, institutionId: string) {
  const template =
    (await db.template.findFirst({
      where: { institutionId, isDefault: true },
      select: templateSelect,
    })) ??
    (await db.template.findFirst({
      where: { institutionId: null },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      select: templateSelect,
    }));
  if (!template) throw conflict('No certificate templates are available', 'NO_TEMPLATES');
  return template;
}

/** A template the institution is allowed to use (own or system), or 404. */
export async function getUsableTemplate(db: Db, institutionId: string, id: string) {
  const template = await db.template.findFirst({
    where: { id, ...visibleTo(institutionId) },
    select: templateSelect,
  });
  if (!template) throw notFound('Template not found');
  return template;
}

export async function listTemplates(institutionId: string) {
  const [templates, def] = await Promise.all([
    prisma.template.findMany({
      where: visibleTo(institutionId),
      select: templateSelect,
      orderBy: [{ institutionId: { sort: 'asc', nulls: 'last' } }, { name: 'asc' }],
    }),
    resolveDefaultTemplate(prisma, institutionId),
  ]);
  return templates.map((t) => serialize(t, def.id));
}

export async function getTemplate(institutionId: string, id: string) {
  const [template, def] = await Promise.all([
    getUsableTemplate(prisma, institutionId, id),
    resolveDefaultTemplate(prisma, institutionId),
  ]);
  return serialize(template, def.id);
}

async function ownTemplate(institutionId: string, id: string) {
  const template = await getUsableTemplate(prisma, institutionId, id);
  if (template.institutionId === null) {
    throw forbidden(
      'Built-in templates cannot be changed. Create your own copy instead.',
      'SYSTEM_TEMPLATE',
    );
  }
  return template;
}

export async function createTemplate(input: CreateTemplateInput, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  const created = await prisma.$transaction(async (tx) => {
    if (input.isDefault) {
      await tx.template.updateMany({ where: { institutionId }, data: { isDefault: false } });
    }
    const template = await tx.template.create({
      data: {
        institutionId,
        name: input.name,
        layout: input.layout,
        config: input.config,
        isDefault: input.isDefault,
      },
      select: templateSelect,
    });
    await recordAudit(tx, {
      action: 'TEMPLATE_CREATED',
      actorUserId: auth.user.id,
      institutionId,
      entityType: 'template',
      entityId: template.id,
      metadata: { name: template.name, layout: template.layout },
      req,
    });
    return template;
  });
  return getTemplate(institutionId, created.id);
}

export async function updateTemplate(id: string, input: UpdateTemplateInput, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  await ownTemplate(institutionId, id);

  await prisma.$transaction(async (tx) => {
    if (input.isDefault) {
      await tx.template.updateMany({
        where: { institutionId, id: { not: id } },
        data: { isDefault: false },
      });
    }
    await tx.template.update({
      where: { id },
      data: {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.layout !== undefined && { layout: input.layout }),
        ...(input.config !== undefined && { config: input.config }),
        ...(input.isDefault && { isDefault: true }),
      },
    });
    await recordAudit(tx, {
      action: 'TEMPLATE_UPDATED',
      actorUserId: auth.user.id,
      institutionId,
      entityType: 'template',
      entityId: id,
      metadata: { changedFields: Object.keys(input) },
      req,
    });
  });
  // Already-issued certificates are unaffected: their PDFs were generated and fingerprinted at issuance
  return getTemplate(institutionId, id);
}

export async function deleteTemplate(id: string, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  await ownTemplate(institutionId, id);
  const [certificates, batches] = await Promise.all([
    prisma.certificate.count({ where: { templateId: id } }),
    prisma.issuanceBatch.count({ where: { templateId: id } }),
  ]);
  if (certificates + batches > 0) {
    throw conflict(
      'Templates that have been used to issue certificates cannot be deleted',
      'TEMPLATE_IN_USE',
    );
  }
  await prisma.$transaction(async (tx) => {
    await tx.template.delete({ where: { id } });
    await recordAudit(tx, {
      action: 'TEMPLATE_DELETED',
      actorUserId: auth.user.id,
      institutionId,
      entityType: 'template',
      entityId: id,
      req,
    });
  });
}

/** A watermarked sample PDF so admins can see a template before issuing with it. */
export async function renderTemplatePreview(institutionId: string, id: string) {
  const template = await getUsableTemplate(prisma, institutionId, id);
  const institution = await prisma.institution.findUniqueOrThrow({
    where: { id: institutionId },
    select: { name: true, logo: true, logoMimeType: true },
  });
  return renderCertificatePdf({
    code: 'CC-PREV-IEWX-XXXX-XXXX',
    recipientName: 'Alex Sample',
    title: 'Sample Programme Title',
    description: 'This preview shows how certificates issued with this template will look.',
    grade: 'Distinction',
    issueDate: new Date(),
    expiryDate: null,
    institution,
    template: {
      layout: template.layout,
      config: templateConfigSchema.parse(template.config ?? {}),
    },
    preview: true,
  });
}
