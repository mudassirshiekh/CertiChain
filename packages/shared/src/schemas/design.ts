import { z } from 'zod';
import { PDF_TEXT_MESSAGE, PDF_TEXT_REGEX } from './certificates';

/**
 * Certificate designer: a custom template is a small, closed description of a page (no HTML, no SVG,
 * no scripts, no URLs). The editor and the PDF renderer both read exactly this structure, in PDF
 * points, so what you see is what is printed. Anything outside this schema is rejected.
 */
export const PAGE_SIZE = {
  landscape: { w: 842, h: 595 },
  portrait: { w: 595, h: 842 },
} as const;
export type Orientation = keyof typeof PAGE_SIZE;

export const DESIGN_LIMITS = {
  maxElements: 40,
  maxImages: 6,
  maxTextLength: 400,
  /** Uploaded images: PNG or JPEG only */
  maxAssetBytes: 300 * 1024,
  /** Imported (flattened) certificate backgrounds */
  maxBackgroundBytes: 6 * 1024 * 1024,
  /** Decoded size limits, checked from the image header before anything decodes it */
  maxImagePixels: 16_000_000,
  maxImageSide: 8000,
  minBackgroundSide: 600,
  maxAssetsPerInstitution: 24,
  minQrSize: 64,
  minIdFontSize: 7,
} as const;

export const FONT_FAMILIES = ['Helvetica', 'Times', 'Courier'] as const;
export const DESIGN_FIELDS = [
  'recipientName',
  'title',
  'institution',
  'issueDate',
  'expiryDate',
  'grade',
  'code',
  'description',
] as const;
export type DesignField = (typeof DESIGN_FIELDS)[number];

export const FIELD_LABELS: Record<DesignField, string> = {
  recipientName: 'Recipient name',
  title: 'Certificate title',
  institution: 'Institution',
  issueDate: 'Issue date',
  expiryDate: 'Expiry date',
  grade: 'Grade',
  code: 'Certificate ID',
  description: 'Description',
};

/** Clearly fake data for previews. Never real people or real certificates. */
export const SAMPLE_VALUES: Record<DesignField, string> = {
  recipientName: 'Alex Sample',
  title: 'Sample Programme Title',
  institution: 'Sample Institution',
  issueDate: '1 January 2026',
  expiryDate: '1 January 2029',
  grade: 'Distinction',
  code: 'CC-SAMP-LEXX-XXXX-XXXX',
  description: 'Sample description text for the preview.',
};

const TOKEN_RE =
  /\{\{(recipientName|title|institution|issueDate|expiryDate|grade|code|description)\}\}/g;
/** Replaces {{field}} tokens. Unknown text is left exactly as written; empty values become blank. */
export const fillTokens = (text: string, values: Partial<Record<DesignField, string | null>>) =>
  text.replace(TOKEN_RE, (_m, key: DesignField) => values[key] ?? '');
export const usesToken = (text: string, field: DesignField) => text.includes(`{{${field}}}`);

/** Fields used in a text, in order, without duplicates. */
export const tokensIn = (text: string): DesignField[] => [
  ...new Set([...text.matchAll(TOKEN_RE)].map((m) => m[1] as DesignField)),
];
/** The field when the whole text is exactly one {{field}} (surrounding spaces ignored), else null. */
export const singleToken = (text: string): DesignField | null => {
  const m = /^\s*\{\{(\w+)\}\}\s*$/.exec(text);
  return m && (DESIGN_FIELDS as readonly string[]).includes(m[1]!) ? (m[1] as DesignField) : null;
};
/**
 * The font size to print: the designed size, or smaller when "shrink" is on and the filled-in text
 * would overflow its box. Widths are estimated conservatively from the font family, so the editor and
 * the PDF always choose the same size (and text errs on the side of fitting rather than clipping).
 */
const WIDTH_FACTOR = {
  Helvetica: [0.55, 0.6],
  Times: [0.46, 0.5],
  Courier: [0.6, 0.6],
} as const;
export function fittedFontSize(
  e: {
    fontFamily: 'Helvetica' | 'Times' | 'Courier';
    bold: boolean;
    fontSize: number;
    letterSpacing: number;
    lineHeight: number;
    w: number;
    h: number;
    shrink: boolean;
  },
  text: string,
): number {
  if (!e.shrink || !text) return e.fontSize;
  const factor = WIDTH_FACTOR[e.fontFamily][e.bold ? 1 : 0];
  const floor = Math.max(8, e.fontSize * 0.55);
  const lines = (size: number) =>
    text
      .split('\n')
      .reduce(
        (n, para) =>
          n +
          Math.max(1, Math.ceil((para.length * (factor * size + e.letterSpacing) * 1.06) / e.w)),
        0,
      );
  let size = e.fontSize;
  while (size > floor && lines(size) * size * e.lineHeight > e.h + 0.5) size -= 0.5;
  return size;
}

/** Characters that may appear in design text: printable on the PDF, and never angle brackets. */
export const sanitizeDesignText = (text: string, max: number = DESIGN_LIMITS.maxTextLength) =>
  [...text]
    .filter((c) => PDF_TEXT_REGEX.test(c) && c !== '<' && c !== '>')
    .join('')
    .slice(0, max);

const sampleText = z
  .string()
  .max(120)
  .regex(PDF_TEXT_REGEX, PDF_TEXT_MESSAGE)
  .regex(/^[^<>]*$/, 'Angle brackets are not allowed');
/** Preview-only values for fields. Real certificates always use the recipient's actual data. */
export const sampleValuesSchema = z
  .object({
    recipientName: sampleText,
    title: sampleText,
    institution: sampleText,
    issueDate: sampleText,
    expiryDate: sampleText,
    grade: sampleText,
    description: sampleText,
  })
  .partial();
export type SampleValues = z.infer<typeof sampleValuesSchema>;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex color like #0f1b3d');
const num = (min: number, max: number) => z.number().finite().min(min).max(max);
const idSchema = z.string().regex(/^[a-z0-9-]{1,40}$/, 'Invalid element id');

const base = {
  id: idSchema,
  name: z.string().trim().max(60).optional(),
  x: num(-50, 1000),
  y: num(-50, 1000),
  w: num(1, 1000),
  h: num(1, 1000),
  locked: z.boolean().default(false),
};

export const textElementSchema = z.object({
  ...base,
  type: z.literal('text'),
  text: z
    .string()
    .max(DESIGN_LIMITS.maxTextLength)
    .regex(PDF_TEXT_REGEX, PDF_TEXT_MESSAGE)
    .regex(/^[^<>]*$/, 'Angle brackets are not allowed'),
  fontFamily: z.enum(FONT_FAMILIES).default('Helvetica'),
  fontSize: num(6, 140).default(14),
  bold: z.boolean().default(false),
  italic: z.boolean().default(false),
  color: hex.default('#1f2937'),
  align: z.enum(['left', 'center', 'right']).default('left'),
  letterSpacing: num(-2, 30).default(0),
  lineHeight: num(0.8, 3).default(1.2),
  /** Where the text sits inside its box */
  valign: z.enum(['top', 'middle', 'bottom']).default('top'),
  /** Make the text smaller (down to about half) when the filled-in text would not fit its box */
  shrink: z.boolean().default(false),
  /** A white backing behind the text so it stays readable over images (required for the ID on imported backgrounds) */
  plate: z.boolean().default(false),
});

export const shapeElementSchema = z.object({
  ...base,
  type: z.literal('shape'),
  shape: z.enum(['rect', 'ellipse', 'line']),
  fill: hex.nullable().default(null),
  stroke: hex.nullable().default(null),
  strokeWidth: num(0, 24).default(1),
  radius: num(0, 200).default(0),
});

export const imageElementSchema = z.object({
  ...base,
  type: z.literal('image'),
  source: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('asset'), assetId: z.string().uuid() }),
    z.object({ kind: z.literal('institutionLogo') }),
  ]),
  /** contain = whole image visible, cover = fill the box and crop the overflow, fill = stretch */
  fit: z.enum(['contain', 'cover', 'fill']).default('contain'),
  /** Which part stays visible when `cover` crops (0 = start, 1 = end) */
  focusX: num(0, 1).default(0.5),
  focusY: num(0, 1).default(0.5),
  /** An imported certificate design, flattened to one image. Not individually editable. */
  background: z.boolean().default(false),
});

/** The verification QR code. It is always drawn on a white plate so it stays scannable. */
export const qrElementSchema = z.object({
  ...base,
  type: z.literal('qr'),
  color: hex.default('#0f1b3d'),
});

export const designElementSchema = z.discriminatedUnion('type', [
  textElementSchema,
  shapeElementSchema,
  imageElementSchema,
  qrElementSchema,
]);
export type DesignElement = z.infer<typeof designElementSchema>;
export type TextElement = z.infer<typeof textElementSchema>;
export type ShapeElement = z.infer<typeof shapeElementSchema>;
export type ImageElement = z.infer<typeof imageElementSchema>;
export type QrElement = z.infer<typeof qrElementSchema>;

const overlaps = (a: DesignElement, b: DesignElement) =>
  Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1 &&
  Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1;

const luminance = (h: string) => {
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const f = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(c[0]!) + 0.7152 * f(c[1]!) + 0.0722 * f(c[2]!);
};
/** WCAG contrast ratio between two #rrggbb colours (1 to 21). */
export const contrastRatio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

/** Structure only. Used to render and to open saved designs, so older designs never stop working. */
export const designBaseSchema = z.object({
  version: z.literal(1),
  orientation: z.enum(['landscape', 'portrait']),
  background: hex.default('#ffffff'),
  /** Overrides for the sample preview only (never used when issuing). The certificate ID is never sampled. */
  samples: sampleValuesSchema.default({}),
  /** Painted bottom to top: later elements are in front */
  elements: z.array(designElementSchema).max(DESIGN_LIMITS.maxElements),
});

/** Everything a design must satisfy to be saved or used for new certificates. */
export const designSchema = designBaseSchema.superRefine((d, ctx) => {
  const page = PAGE_SIZE[d.orientation];
  const ids = new Set<string>();
  d.elements.forEach((e, i) => {
    const bad = (message: string) =>
      ctx.addIssue({ code: 'custom', path: ['elements', i], message });
    if (ids.has(e.id)) bad('Duplicate element id');
    ids.add(e.id);
    if (e.x < -1 || e.y < -1 || e.x + e.w > page.w + 1 || e.y + e.h > page.h + 1) {
      bad('Every element must stay inside the page');
    }
    if (e.type === 'qr' && (e.w < DESIGN_LIMITS.minQrSize || e.h < DESIGN_LIMITS.minQrSize)) {
      bad(`The verification QR code must be at least ${DESIGN_LIMITS.minQrSize} points wide`);
    }
    if (e.type === 'text' && e.h < e.fontSize * e.lineHeight - 0.01) {
      bad(
        'This text box is too short for its text size, so the text would not print. Make the box taller.',
      );
    }
    if (e.type === 'qr' && Math.abs(e.w - e.h) > 1) bad('The verification QR code must be square');
    if (e.type === 'qr' && contrastRatio(e.color, '#ffffff') < 7) {
      bad('Use a dark colour for the verification QR code so it stays scannable');
    }
  });
  if (d.elements.filter((e) => e.type === 'image').length > DESIGN_LIMITS.maxImages) {
    ctx.addIssue({ code: 'custom', message: `At most ${DESIGN_LIMITS.maxImages} images` });
  }
  const qrs = d.elements.filter((e) => e.type === 'qr');
  if (qrs.length < 1 || qrs.length > 2) {
    ctx.addIssue({ code: 'custom', message: 'Keep one verification QR code (at most two)' });
  }
  const idText = d.elements.find(
    (e) =>
      e.type === 'text' && usesToken(e.text, 'code') && e.fontSize >= DESIGN_LIMITS.minIdFontSize,
  );
  if (!idText) {
    ctx.addIssue({
      code: 'custom',
      message: `Keep the certificate ID visible: a text with {{code}} at ${DESIGN_LIMITS.minIdFontSize} pt or larger`,
    });
  }

  // Nothing may sit in front of the QR code or the certificate ID
  const idTexts = d.elements.filter((e) => e.type === 'text' && usesToken(e.text, 'code'));
  const isMandatory = (e: DesignElement) => e.type === 'qr' || idTexts.includes(e);
  d.elements.forEach((m, i) => {
    if (!isMandatory(m)) return;
    for (const e of d.elements.slice(i + 1)) {
      const covers =
        e.type === 'image' ||
        e.type === 'text' ||
        e.type === 'qr' ||
        (e.type === 'shape' && (e.shape === 'line' || e.fill !== null));
      if (covers && overlaps(m, e)) {
        ctx.addIssue({
          code: 'custom',
          path: ['elements', d.elements.indexOf(e)],
          message: `An element is in front of the ${m.type === 'qr' ? 'verification QR code' : 'certificate ID'}. Move it away or send it behind.`,
        });
      }
    }
  });

  // The ID must be readable: against the page colour, or on its white backing
  const hasBackgroundImage = d.elements.some((e) => e.type === 'image' && e.background);
  if (d.elements.filter((e) => e.type === 'image' && e.background).length > 1) {
    ctx.addIssue({ code: 'custom', message: 'Use only one imported background' });
  }
  for (const t of idTexts) {
    if (t.type !== 'text') continue;
    if (hasBackgroundImage && !t.plate) {
      ctx.addIssue({
        code: 'custom',
        message:
          'Turn on “Readable backing” for the certificate ID so it stays legible on the imported background',
      });
    } else if (
      !hasBackgroundImage &&
      contrastRatio(t.color, t.plate ? '#ffffff' : d.background) < 4.5
    ) {
      ctx.addIssue({
        code: 'custom',
        message:
          'The certificate ID needs more contrast with the page. Use a darker or lighter colour.',
      });
    }
  }
});
export type CertificateDesign = z.infer<typeof designSchema>;

/** What a preview shows for each field: the design's own samples over the built-in fake data. */
export const sampleValuesFor = (
  d: Pick<CertificateDesign, 'samples'>,
): Record<DesignField, string> => ({
  ...SAMPLE_VALUES,
  ...d.samples,
});

/** Template snapshot pinned to a certificate when it is created, so later edits never change it. */
export const templateSnapshotSchema = z.object({
  layout: z.enum(['CLASSIC', 'MODERN', 'MINIMAL', 'CUSTOM']),
  config: z.unknown(),
  design: z.unknown().nullable().optional(),
  templateVersion: z.number().int().optional(),
});
export type TemplateSnapshot = z.infer<typeof templateSnapshotSchema>;
