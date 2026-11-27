import { templateConfigSchema, type TemplateLayout } from '@certichain/shared';
import { renderToBuffer } from '@react-pdf/renderer';
import QRCode from 'qrcode';
import { env } from '../config/env';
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
  institution: { name: string; logo: Uint8Array | null; logoMimeType: string | null };
  template: { layout: TemplateLayout; config: unknown };
  preview?: boolean;
}

function logoSource(inst: RenderInput['institution']): CertificateView['institutionLogo'] {
  if (!inst.logo) return null;
  if (inst.logoMimeType === 'image/png') return { data: Buffer.from(inst.logo), format: 'png' };
  if (inst.logoMimeType === 'image/jpeg') return { data: Buffer.from(inst.logo), format: 'jpg' };
  return null;
}

/** Renders the certificate PDF and returns its bytes. */
export async function renderCertificatePdf(input: RenderInput): Promise<Buffer> {
  const config = templateConfigSchema.parse(input.template.config ?? {});
  const url = verifyUrl(input.code);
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
  };
  return renderToBuffer(<CertificateDocument view={view} />);
}
