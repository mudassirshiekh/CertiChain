import {
  designBaseSchema,
  usesToken,
  templateConfigSchema,
  type CertificateDesign,
  type TemplateLayout,
} from '@certichain/shared';
import { renderToBuffer } from '@react-pdf/renderer';
import QRCode from 'qrcode';
import { env } from '../config/env';
import { prisma } from '../db/prisma';
import { formatLongDate } from '../lib/dates';
import { CertificateDocument, type CertificateView } from './CertificateDocument';

/** Public verification link embedded in the QR code. Contains only the opaque certificate id. */
export const verifyUrl = (code: string) => `${env.APP_URL.replace(/\/$/, '')}/verify/${code}`;

export const qrDataUrl = (url: string, color = '#0f1b3d') =>
  QRCode.toDataURL(url, {
    errorCorrectionLevel: 'M',
    margin: 0,
    width: 300,
    color: { dark: color, light: '#ffffff' },
  });

export interface RenderInput {
  code: string;
  recipientName: string;
  title: string;
  description: string | null;
  grade: string | null;
  issueDate: Date;
  expiryDate: Date | null;
  institution: {
    name: string;
    logo: Uint8Array | null;
    logoMimeType: string | null;
    isDemo?: boolean;
  };
  template: { layout: TemplateLayout; config: unknown; design?: unknown };
  preview?: boolean;
  /** Set when the certificate is anchored on a test network. */
  testNetwork?: string | null;
}

function logoSource(inst: RenderInput['institution']): CertificateView['institutionLogo'] {
  if (!inst.logo) return null;
  if (inst.logoMimeType === 'image/png') return { data: Buffer.from(inst.logo), format: 'png' };
  if (inst.logoMimeType === 'image/jpeg') return { data: Buffer.from(inst.logo), format: 'jpg' };
  return null;
}

async function designInputs(input: RenderInput, url: string) {
  const design: CertificateDesign = designBaseSchema.parse(input.template.design);
  // Older designs are opened leniently, but a certificate is never printed without its QR code and ID
  const hasQr = design.elements.some((e) => e.type === 'qr');
  const hasId = design.elements.some((e) => e.type === 'text' && usesToken(e.text, 'code'));
  if (!hasQr || !hasId) {
    throw new Error('This design is missing the verification QR code or the certificate ID');
  }
  const ids = design.elements.flatMap((e) =>
    e.type === 'image' && e.source.kind === 'asset' ? [e.source.assetId] : [],
  );
  const rows = ids.length
    ? await prisma.templateAsset.findMany({
        where: { id: { in: ids } },
        select: { id: true, mimeType: true, content: true },
      })
    : [];
  const assets = Object.fromEntries(
    rows.map((r) => [
      r.id,
      {
        data: Buffer.from(r.content),
        format: r.mimeType === 'image/png' ? ('png' as const) : ('jpg' as const),
      },
    ]),
  );
  const qr = Object.fromEntries(
    await Promise.all(
      design.elements
        .flatMap((e) => (e.type === 'qr' ? [e] : []))
        .map(async (e) => [e.id, await qrDataUrl(url, e.color)] as const),
    ),
  );
  return { design, assets, qr };
}

/** Renders the certificate PDF and returns its bytes. */
export async function renderCertificatePdf(input: RenderInput): Promise<Buffer> {
  const config = templateConfigSchema.parse(input.template.config ?? {});
  const url = verifyUrl(input.code);
  const custom = input.template.layout === 'CUSTOM' ? await designInputs(input, url) : null;
  const view: CertificateView = {
    code: input.code,
    recipientName: input.recipientName,
    title: input.title,
    description: input.description,
    grade: input.grade,
    issueDate: formatLongDate(input.issueDate),
    expiryDate: input.expiryDate ? formatLongDate(input.expiryDate) : null,
    institutionName: input.institution.name,
    institutionLogo: logoSource(input.institution),
    verifyUrl: url,
    qrDataUrl: await qrDataUrl(url, config.primaryColor),
    layout: input.template.layout,
    config,
    preview: input.preview,
    demo: input.institution.isDemo === true,
    testNetwork: input.testNetwork ?? null,
    designed: custom && {
      ...custom,
      institutionLogo: logoSource(input.institution),
      values: {
        ...{
          recipientName: input.recipientName,
          title: input.title,
          institution: input.institution.name,
          issueDate: formatLongDate(input.issueDate),
          expiryDate: input.expiryDate ? formatLongDate(input.expiryDate) : null,
          grade: input.grade,
          code: input.code,
          description: input.description,
        },
        // Sample overrides are for previews only: a real certificate always uses the real data
        ...(input.preview ? custom.design.samples : {}),
      },
    },
  };
  return renderToBuffer(<CertificateDocument view={view} />);
}
