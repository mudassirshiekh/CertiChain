import {
  DESIGN_LIMITS,
  buildImportedDesign,
  findStarter,
  designSchema,
  templateConfigSchema,
  type CertificateDesign,
  type TemplateSnapshot,
  type CreateTemplateInput,
  type UpdateTemplateInput,
} from '@certichain/shared';
import type { Request } from 'express';
import { prisma, type Db } from '../../db/prisma';
import type { Prisma } from '../../generated/prisma/client';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { parse } from '../../lib/http';
import { renderCertificatePdf } from '../../pdf/render';
import { readImageInfo } from '../../lib/imageSize';
import { recordAudit } from '../audit/audit.service';

export const templateSelect = {
  id: true,
  institutionId: true,
  name: true,
  layout: true,
  config: true,
  design: true,
  version: true,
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

/** Immutable copy of a template, stored on each certificate when it is created. */
export const snapshotOf = (t: {
  layout: TemplateSnapshot['layout'];
  config: unknown;
  design: unknown;
  version: number;
}): Prisma.InputJsonValue =>
  ({
    layout: t.layout,
    config: t.config,
    design: t.design ?? null,
    templateVersion: t.version,
  }) as Prisma.InputJsonValue;

/** What to render with: the certificate's own snapshot when it has one, else the live template. */
export function renderSource(
  snapshot: unknown,
  live: { layout: TemplateSnapshot['layout']; config: unknown; design?: unknown },
) {
  const s = snapshot as Partial<TemplateSnapshot> | null;
  return s?.layout
    ? { layout: s.layout, config: s.config ?? {}, design: s.design ?? null }
    : { layout: live.layout, config: live.config, design: live.design ?? null };
}

/** A design the institution may save: valid, and only its own uploaded images. */
async function validDesign(
  db: Db,
  institutionId: string,
  raw: unknown,
): Promise<CertificateDesign> {
  const design = parse(designSchema, raw);
  const assetIds = design.elements.flatMap((e) =>
    e.type === 'image' && e.source.kind === 'asset' ? [e.source.assetId] : [],
  );
  if (assetIds.length) {
    const found = await db.templateAsset.count({
      where: { id: { in: [...new Set(assetIds)] }, institutionId },
    });
    if (found !== new Set(assetIds).size) throw badRequest('An image in this design was not found');
  }
  return design;
}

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
  if ((input.layout === 'CUSTOM') !== (input.design !== undefined)) {
    throw badRequest('Custom templates need a design, and other layouts cannot have one');
  }
  const design =
    input.design !== undefined ? await validDesign(prisma, institutionId, input.design) : null;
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
        design: design ?? undefined,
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
  const current = await ownTemplate(institutionId, id);
  const layout = input.layout ?? current.layout;
  if (input.design !== undefined && layout !== 'CUSTOM') {
    throw badRequest('Only custom templates have a design');
  }
  if (
    layout === 'CUSTOM' &&
    input.layout &&
    input.layout !== current.layout &&
    input.design === undefined
  ) {
    throw badRequest('Provide a design to switch to a custom layout');
  }
  const design =
    input.design !== undefined ? await validDesign(prisma, institutionId, input.design) : undefined;
  const changesLook =
    input.layout !== undefined || input.config !== undefined || design !== undefined;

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
        ...(design !== undefined && { design }),
        ...(changesLook && { version: { increment: 1 } }),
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
    select: { name: true, logo: true, logoMimeType: true, isDemo: true },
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
      design: template.design,
    },
    preview: true,
  });
}

/** An editable copy of any template the institution can use (system templates included). */
export async function duplicateTemplate(id: string, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  const source = await getUsableTemplate(prisma, institutionId, id);
  const copy = await prisma.$transaction(async (tx) => {
    const created = await tx.template.create({
      data: {
        institutionId,
        name: `Copy of ${source.name}`.slice(0, 120),
        layout: source.layout,
        config: source.config as Prisma.InputJsonValue,
        design: (source.design as Prisma.InputJsonValue | null) ?? undefined,
      },
      select: templateSelect,
    });
    await recordAudit(tx, {
      action: 'TEMPLATE_CREATED',
      actorUserId: auth.user.id,
      institutionId,
      entityType: 'template',
      entityId: created.id,
      metadata: { name: created.name, layout: created.layout, duplicatedFrom: id },
      req,
    });
    return created;
  });
  return getTemplate(institutionId, copy.id);
}

/** Copies one of the built-in editable starter designs into the institution's own templates. */
export async function createFromStarter(key: string, name: string | undefined, req: Request) {
  const starter = findStarter(key);
  if (!starter) throw notFound('Starter template not found');
  const design = starter.build();
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  const created = await prisma.$transaction(async (tx) => {
    const template = await tx.template.create({
      data: {
        institutionId,
        name: (name?.trim() || starter.name).slice(0, 120),
        layout: 'CUSTOM',
        config: templateConfigSchema.parse({}),
        design,
      },
      select: templateSelect,
    });
    await recordAudit(tx, {
      action: 'TEMPLATE_CREATED',
      actorUserId: auth.user.id,
      institutionId,
      entityType: 'template',
      entityId: template.id,
      metadata: { name: template.name, layout: 'CUSTOM', starter: key },
      req,
    });
    return template;
  });
  return getTemplate(institutionId, created.id);
}

// ── Design images ──

export type AssetKind = 'IMAGE' | 'BACKGROUND';

/**
 * Stores a design image. The file's own header decides the type and size (SVG, HTML, PDF and anything
 * else are refused), and the declared dimensions are bounded before anything could decode the pixels.
 */
export async function uploadTemplateAsset(body: unknown, req: Request, kind: AssetKind = 'IMAGE') {
  const institutionId = req.auth!.user.institutionId!;
  if (!Buffer.isBuffer(body) || body.length === 0) throw badRequest('Upload a PNG or JPEG image');
  const maxBytes =
    kind === 'BACKGROUND' ? DESIGN_LIMITS.maxBackgroundBytes : DESIGN_LIMITS.maxAssetBytes;
  if (body.length > maxBytes) {
    const mb = maxBytes / 1024 / 1024;
    throw badRequest(
      kind === 'BACKGROUND'
        ? `Backgrounds must be ${mb} MB or smaller`
        : `Images must be ${maxBytes / 1024} KB or smaller`,
    );
  }
  const info = readImageInfo(body);
  if (!info) throw badRequest('Only PNG and JPEG images can be used');
  const { width, height } = info;
  if (
    width < 1 ||
    height < 1 ||
    width > DESIGN_LIMITS.maxImageSide ||
    height > DESIGN_LIMITS.maxImageSide ||
    width * height > DESIGN_LIMITS.maxImagePixels
  ) {
    throw badRequest('This image is too large. Use one up to 8000 px on a side (16 megapixels).');
  }
  if (kind === 'BACKGROUND' && Math.max(width, height) < DESIGN_LIMITS.minBackgroundSide) {
    throw badRequest(
      `This image is too small for a certificate background. Use at least ${DESIGN_LIMITS.minBackgroundSide} px on the long side.`,
    );
  }
  const count = await prisma.templateAsset.count({
    where: { institutionId, kind: { not: 'BADGE' } },
  });
  if (count >= DESIGN_LIMITS.maxAssetsPerInstitution) {
    throw conflict(
      `You can keep at most ${DESIGN_LIMITS.maxAssetsPerInstitution} design images`,
      'ASSET_LIMIT',
    );
  }
  return prisma.templateAsset.create({
    data: {
      institutionId,
      mimeType: info.mime,
      content: new Uint8Array(body),
      sizeBytes: body.length,
      kind,
      width,
      height,
    },
    select: { id: true, mimeType: true, sizeBytes: true, kind: true, width: true, height: true },
  });
}

/** A new custom template built around an uploaded, flattened certificate image. */
export async function createFromBackground(
  input: { assetId: string; name?: string; fit?: 'contain' | 'cover' | 'fill' },
  req: Request,
) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  const asset = await prisma.templateAsset.findFirst({
    where: { id: input.assetId, institutionId, kind: 'BACKGROUND' },
    select: { id: true, width: true, height: true },
  });
  if (!asset || !asset.width || !asset.height) throw notFound('Background image not found');
  // Orientation follows the image itself
  const orientation = asset.width >= asset.height ? 'landscape' : 'portrait';
  const design = buildImportedDesign({
    assetId: asset.id,
    orientation,
    fit: input.fit ?? 'cover',
  });
  const created = await prisma.$transaction(async (tx) => {
    const template = await tx.template.create({
      data: {
        institutionId,
        name: (input.name?.trim() || 'Imported design').slice(0, 120),
        layout: 'CUSTOM',
        config: templateConfigSchema.parse({}),
        design,
      },
      select: templateSelect,
    });
    await recordAudit(tx, {
      action: 'TEMPLATE_CREATED',
      actorUserId: auth.user.id,
      institutionId,
      entityType: 'template',
      entityId: template.id,
      metadata: { name: template.name, layout: 'CUSTOM', imported: true },
      req,
    });
    return template;
  });
  return getTemplate(institutionId, created.id);
}

export async function getTemplateAsset(institutionId: string, id: string) {
  const asset = await prisma.templateAsset.findFirst({
    where: { id, institutionId },
    select: { mimeType: true, content: true },
  });
  if (!asset) throw notFound('Image not found');
  return { mime: asset.mimeType, bytes: Buffer.from(asset.content) };
}
