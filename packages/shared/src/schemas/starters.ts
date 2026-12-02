import {
  PAGE_SIZE,
  imageElementSchema,
  qrElementSchema,
  shapeElementSchema,
  textElementSchema,
  type CertificateDesign,
  type DesignElement,
  type ImageElement,
  type Orientation,
  type ShapeElement,
  type TextElement,
} from './design';

/**
 * The built-in certificate designs. The first six are the defaults every institution sees; all of them
 * are copied into an institution's own templates when chosen, so editing one never changes a design
 * somebody already saved. Everything is built from the same editable elements the designer offers.
 *
 * Conventions that keep the PDF faithful: every text box is at least one line tall (react-pdf drops a
 * line that does not fit), names and titles use `shrink` so long values stay on the page, and the QR code
 * and certificate ID are always the last elements so nothing can sit in front of them.
 */
const WHITE = '#ffffff';

let seq = 0;
const nid = (p: string) => `${p}-${++seq}`;

type TextOpts = Partial<TextElement> & { lines?: number };
/** Height follows the font size and line count unless given, so a box can never be too short. */
const text = (t: string, x: number, y: number, w: number, o: TextOpts = {}): TextElement => {
  const { lines = 1, ...rest } = o;
  const size = rest.fontSize ?? 14;
  const h = rest.h ?? Math.ceil(size * (rest.lineHeight ?? 1.2) * lines) + 1;
  return textElementSchema.parse({ id: nid('text'), type: 'text', text: t, x, y, w, h, ...rest });
};
const rect = (x: number, y: number, w: number, h: number, o: Partial<ShapeElement> = {}) =>
  shapeElementSchema.parse({ id: nid('shape'), type: 'shape', shape: 'rect', x, y, w, h, ...o });
const ellipse = (x: number, y: number, w: number, h: number, o: Partial<ShapeElement> = {}) =>
  shapeElementSchema.parse({ id: nid('ring'), type: 'shape', shape: 'ellipse', x, y, w, h, ...o });
const line = (x: number, y: number, w: number, color: string, strokeWidth = 1) =>
  shapeElementSchema.parse({
    id: nid('line'),
    type: 'shape',
    shape: 'line',
    x,
    y,
    w,
    h: Math.max(strokeWidth, 1),
    stroke: color,
    strokeWidth,
  });
const logo = (x: number, y: number, w: number, h: number) =>
  imageElementSchema.parse({
    id: nid('logo'),
    type: 'image',
    source: { kind: 'institutionLogo' },
    x,
    y,
    w,
    h,
  });
const qr = (x: number, y: number, size: number, color: string) =>
  qrElementSchema.parse({ id: nid('qr'), type: 'qr', x, y, w: size, h: size, color });
/** The always-visible certificate ID line (the designer will not let it be removed). */
const idText = (
  x: number,
  y: number,
  w: number,
  color: string,
  align: 'left' | 'center' = 'left',
) =>
  text('Certificate ID: {{code}}', x, y, w, {
    fontFamily: 'Courier',
    fontSize: 9,
    color,
    align,
  });

/** An L-shaped corner bracket. */
function bracket(
  x: number,
  y: number,
  len: number,
  t: number,
  color: string,
  corner: 'tl' | 'tr' | 'bl' | 'br',
): ShapeElement[] {
  const right = corner === 'tr' || corner === 'br';
  const bottom = corner === 'bl' || corner === 'br';
  return [
    rect(right ? x - len : x, bottom ? y - t : y, len, t, { fill: color }),
    rect(right ? x - t : x, bottom ? y - len : y, t, len, { fill: color }),
  ];
}
/** A hairline with a small dot in the middle. */
function divider(cx: number, y: number, half: number, gap: number, color: string, dot = 5) {
  return [
    line(cx - gap - half, y, half, color, 0.9),
    ellipse(cx - dot / 2, y - dot / 2 + 0.5, dot, dot, { fill: color }),
    line(cx + gap, y, half, color, 0.9),
  ];
}
const rings = (cx: number, cy: number, radii: number[], color: string, sw = 1) =>
  radii.map((r) => ellipse(cx - r, cy - r, r * 2, r * 2, { stroke: color, strokeWidth: sw }));

const design = (
  orientation: Orientation,
  background: string,
  elements: DesignElement[],
): CertificateDesign => ({ version: 1, orientation, background, samples: {}, elements });

// ───────────────────────────── 1. Classic ─────────────────────────────
function classic(): CertificateDesign {
  const NAVY = '#14213d';
  const GOLD = '#b08a3e';
  const MUTED = '#6b6455';
  return design('landscape', '#fffdf8', [
    ...rings(421, 298, [190, 168, 146], '#efe8d6', 1),
    rect(24, 24, 794, 547, { stroke: NAVY, strokeWidth: 2.5 }),
    rect(34, 34, 774, 527, { stroke: GOLD, strokeWidth: 0.8 }),
    rect(40, 40, 762, 515, { stroke: NAVY, strokeWidth: 0.4 }),
    ...bracket(50, 50, 36, 3, GOLD, 'tl'),
    ...bracket(792, 50, 36, 3, GOLD, 'tr'),
    ...bracket(50, 545, 36, 3, GOLD, 'bl'),
    ...bracket(792, 545, 36, 3, GOLD, 'br'),
    logo(381, 54, 80, 54),
    text('CERTIFICATE', 121, 116, 600, {
      fontFamily: 'Times',
      fontSize: 40,
      bold: true,
      color: NAVY,
      align: 'center',
      letterSpacing: 10,
    }),
    text('OF COMPLETION', 121, 164, 600, {
      fontSize: 11,
      bold: true,
      color: GOLD,
      align: 'center',
      letterSpacing: 8,
    }),
    ...divider(421, 196, 100, 14, GOLD),
    text('This is to certify that', 121, 208, 600, {
      fontFamily: 'Times',
      italic: true,
      fontSize: 14,
      color: MUTED,
      align: 'center',
    }),
    text('{{recipientName}}', 61, 230, 720, {
      fontFamily: 'Times',
      italic: true,
      fontSize: 46,
      color: NAVY,
      align: 'center',
      valign: 'middle',
      shrink: true,
    }),
    line(231, 292, 380, GOLD, 0.8),
    text('has successfully completed', 121, 304, 600, {
      fontSize: 12,
      color: MUTED,
      align: 'center',
      letterSpacing: 0.5,
    }),
    text('{{title}}', 81, 326, 680, {
      fontFamily: 'Times',
      fontSize: 27,
      bold: true,
      color: NAVY,
      align: 'center',
      valign: 'middle',
      shrink: true,
      lines: 2,
      lineHeight: 1.15,
    }),
    text('{{description}}', 141, 394, 560, {
      fontSize: 10.5,
      color: MUTED,
      align: 'center',
      lines: 2,
      lineHeight: 1.35,
      shrink: true,
    }),
    line(96, 504, 190, NAVY, 0.7),
    text('Authorised signature', 96, 510, 190, { fontSize: 9, color: MUTED, letterSpacing: 0.4 }),
    text('ISSUED', 321, 484, 200, {
      fontSize: 8,
      bold: true,
      color: GOLD,
      align: 'center',
      letterSpacing: 4,
    }),
    text('{{issueDate}}', 321, 498, 200, {
      fontFamily: 'Times',
      fontSize: 15,
      color: NAVY,
      align: 'center',
    }),
    idText(271, 536, 300, MUTED, 'center'),
    qr(716, 462, 90, NAVY),
  ]);
}

// ───────────────────────────── 2. Modern ─────────────────────────────
function modern(): CertificateDesign {
  const NAVY = '#0f1b3d';
  const TEAL = '#0d9488';
  const MUTED = '#64748b';
  return design('landscape', WHITE, [
    rect(0, 0, 280, 595, { fill: NAVY }),
    rect(280, 0, 8, 595, { fill: TEAL }),
    ...rings(140, 500, [66, 46, 26], '#27406b', 1.5),
    logo(44, 50, 150, 78),
    text('{{institution}}', 44, 148, 200, {
      fontSize: 15,
      bold: true,
      color: WHITE,
      lines: 2,
      lineHeight: 1.25,
      shrink: true,
    }),
    text('ISSUED', 44, 372, 200, { fontSize: 8, bold: true, color: '#8fa7c8', letterSpacing: 3 }),
    text('{{issueDate}}', 44, 388, 200, { fontSize: 14, color: WHITE }),
    rect(702, 60, 14, 14, { fill: TEAL }),
    rect(722, 60, 14, 14, { fill: NAVY }),
    rect(742, 60, 14, 14, { fill: '#cbd5e1' }),
    text('CERTIFICATE OF COMPLETION', 330, 64, 360, {
      fontSize: 11,
      bold: true,
      color: TEAL,
      letterSpacing: 4,
    }),
    text('{{recipientName}}', 330, 98, 460, {
      fontSize: 40,
      bold: true,
      color: NAVY,
      lines: 2,
      lineHeight: 1.08,
      valign: 'bottom',
      shrink: true,
    }),
    rect(330, 208, 56, 4, { fill: TEAL }),
    text('has successfully completed', 330, 226, 460, { fontSize: 13, color: MUTED }),
    text('{{title}}', 330, 252, 460, {
      fontSize: 25,
      bold: true,
      color: '#1e293b',
      lines: 3,
      lineHeight: 1.15,
      shrink: true,
    }),
    text('{{grade}}', 330, 350, 460, { fontSize: 15, bold: true, color: TEAL }),
    text('{{description}}', 330, 380, 460, {
      fontSize: 11,
      color: MUTED,
      lines: 3,
      lineHeight: 1.4,
      shrink: true,
    }),
    line(330, 496, 170, NAVY, 0.7),
    text('Authorised signature', 330, 502, 170, { fontSize: 9, color: MUTED }),
    idText(330, 550, 330, MUTED),
    qr(702, 468, 88, NAVY),
  ]);
}

// ───────────────────────────── 3. Minimal (portrait) ─────────────────────────────
function minimal(): CertificateDesign {
  const INK = '#111827';
  const TEAL = '#0d9488';
  const MUTED = '#6b7280';
  return design('portrait', WHITE, [
    rect(60, 56, 475, 1.5, { fill: INK }),
    line(60, 62, 475, '#d1d5db', 0.5),
    logo(257, 98, 80, 56),
    text('CERTIFICATE', 60, 184, 475, {
      fontFamily: 'Times',
      fontSize: 32,
      color: INK,
      align: 'center',
      letterSpacing: 11,
    }),
    text('OF ACHIEVEMENT', 60, 228, 475, {
      fontSize: 9,
      color: MUTED,
      align: 'center',
      letterSpacing: 7,
    }),
    rect(291, 256, 12, 3, { fill: TEAL }),
    text('presented to', 60, 288, 475, {
      fontFamily: 'Times',
      italic: true,
      fontSize: 14,
      color: MUTED,
      align: 'center',
    }),
    text('{{recipientName}}', 40, 314, 515, {
      fontFamily: 'Times',
      fontSize: 40,
      color: INK,
      align: 'center',
      valign: 'middle',
      shrink: true,
    }),
    line(237, 380, 120, INK, 0.8),
    text('for completing', 60, 396, 475, { fontSize: 11, color: MUTED, align: 'center' }),
    text('{{title}}', 60, 420, 475, {
      fontSize: 21,
      bold: true,
      color: INK,
      align: 'center',
      valign: 'middle',
      lines: 2,
      lineHeight: 1.2,
      shrink: true,
    }),
    text('{{description}}', 100, 486, 395, {
      fontSize: 10.5,
      color: MUTED,
      align: 'center',
      lines: 3,
      lineHeight: 1.45,
      shrink: true,
    }),
    text('{{institution}}', 60, 586, 475, {
      fontFamily: 'Times',
      fontSize: 15,
      bold: true,
      color: INK,
      align: 'center',
      shrink: true,
    }),
    text('{{issueDate}}', 60, 610, 475, { fontSize: 10, color: MUTED, align: 'center' }),
    line(60, 726, 170, INK, 0.7),
    text('Authorised signature', 60, 732, 170, { fontSize: 9, color: MUTED }),
    line(60, 770, 475, '#d1d5db', 0.5),
    idText(60, 800, 330, MUTED),
    qr(447, 710, 88, INK),
  ]);
}

// ───────────────────────────── 4. Royal Premium ─────────────────────────────
function royalPremium(): CertificateDesign {
  const NAVY = '#0a1530';
  const GOLD = '#c9a24a';
  const GOLD_LIGHT = '#e6cd8a';
  const IVORY = '#f6f0df';
  const SOFT = '#c9c0a8';
  return design('landscape', NAVY, [
    ...rings(421, 298, [252, 218, 184], '#13264c', 1.2),
    rect(16, 16, 810, 563, { stroke: GOLD, strokeWidth: 3 }),
    rect(28, 28, 786, 539, { stroke: GOLD, strokeWidth: 0.8 }),
    rect(36, 36, 770, 523, { stroke: '#7a6330', strokeWidth: 0.5 }),
    ...bracket(46, 46, 42, 3, GOLD, 'tl'),
    ...bracket(796, 46, 42, 3, GOLD, 'tr'),
    ...bracket(46, 549, 42, 3, GOLD, 'bl'),
    ...bracket(796, 549, 42, 3, GOLD, 'br'),
    ellipse(381, 52, 80, 80, { fill: NAVY, stroke: GOLD, strokeWidth: 2 }),
    ellipse(387, 58, 68, 68, { stroke: GOLD, strokeWidth: 0.6 }),
    logo(396, 67, 50, 50),
    text('CERTIFICATE', 121, 144, 600, {
      fontFamily: 'Times',
      fontSize: 44,
      bold: true,
      color: GOLD,
      align: 'center',
      letterSpacing: 12,
    }),
    text('OF EXCELLENCE', 121, 200, 600, {
      fontSize: 11,
      bold: true,
      color: IVORY,
      align: 'center',
      letterSpacing: 10,
    }),
    ...divider(421, 230, 110, 14, GOLD),
    text('PROUDLY PRESENTED TO', 121, 244, 600, {
      fontSize: 9,
      color: '#d8cfb6',
      align: 'center',
      letterSpacing: 5,
      lineHeight: 1.5,
    }),
    text('{{recipientName}}', 61, 262, 720, {
      fontFamily: 'Times',
      italic: true,
      fontSize: 48,
      color: IVORY,
      align: 'center',
      valign: 'middle',
      shrink: true,
    }),
    line(231, 332, 380, GOLD, 1),
    line(281, 336, 280, GOLD, 0.4),
    text('in recognition of outstanding achievement in', 121, 346, 600, {
      fontFamily: 'Times',
      italic: true,
      fontSize: 13,
      color: SOFT,
      align: 'center',
    }),
    text('{{title}}', 81, 368, 680, {
      fontFamily: 'Times',
      fontSize: 25,
      bold: true,
      color: GOLD_LIGHT,
      align: 'center',
      valign: 'middle',
      lines: 2,
      lineHeight: 1.15,
      shrink: true,
    }),
    text('{{description}}', 161, 430, 520, {
      fontSize: 10.5,
      color: '#d8cfb6',
      align: 'center',
      lines: 2,
      lineHeight: 1.35,
      shrink: true,
    }),
    line(96, 510, 180, GOLD, 0.8),
    text('Authorised signature', 96, 516, 180, { fontSize: 9, color: SOFT, letterSpacing: 0.4 }),
    text('ISSUED', 321, 484, 200, {
      fontSize: 8,
      bold: true,
      color: GOLD,
      align: 'center',
      letterSpacing: 4,
    }),
    text('{{issueDate}}', 321, 498, 200, {
      fontFamily: 'Times',
      fontSize: 15,
      color: IVORY,
      align: 'center',
    }),
    idText(271, 536, 300, GOLD_LIGHT, 'center'),
    qr(716, 460, 92, NAVY),
  ]);
}

// ───────────────────────────── 5. Modern Corporate ─────────────────────────────
function modernCorporate(): CertificateDesign {
  const INK = '#0f172a';
  const BLUE = '#2563eb';
  const SLATE = '#475569';
  const MUTED = '#64748b';
  return design('landscape', WHITE, [
    rect(540, 418, 302, 177, { fill: '#f1f5f9' }),
    rect(0, 0, 18, 595, { fill: BLUE }),
    rect(18, 0, 6, 595, { fill: '#93c5fd' }),
    rect(24, 0, 2, 595, { fill: INK }),
    // geometric cluster
    rect(716, 56, 18, 18, { fill: BLUE }),
    rect(740, 56, 18, 18, { fill: '#93c5fd' }),
    rect(764, 56, 18, 18, { fill: INK }),
    rect(716, 80, 18, 18, { fill: '#dbeafe' }),
    rect(740, 80, 18, 18, { fill: BLUE }),
    rect(764, 80, 18, 18, { fill: '#93c5fd' }),
    logo(70, 52, 96, 52),
    text('{{institution}}', 184, 66, 380, {
      fontSize: 13,
      bold: true,
      color: INK,
      letterSpacing: 0.3,
      shrink: true,
    }),
    text('CERTIFICATE OF COMPLETION', 70, 150, 560, {
      fontSize: 12,
      bold: true,
      color: BLUE,
      letterSpacing: 5,
    }),
    text('{{recipientName}}', 70, 174, 700, {
      fontSize: 46,
      bold: true,
      color: INK,
      valign: 'middle',
      lineHeight: 1.1,
      shrink: true,
    }),
    rect(70, 240, 76, 5, { fill: BLUE }),
    text('for successfully completing', 70, 262, 560, { fontSize: 13, color: SLATE }),
    text('{{title}}', 70, 288, 660, {
      fontSize: 25,
      bold: true,
      color: INK,
      lines: 2,
      lineHeight: 1.18,
      shrink: true,
    }),
    text('{{grade}}', 70, 350, 400, { fontSize: 14, bold: true, color: BLUE }),
    text('{{description}}', 70, 376, 470, {
      fontSize: 11,
      color: MUTED,
      lines: 2,
      lineHeight: 1.4,
      shrink: true,
    }),
    text('ISSUED', 70, 448, 160, { fontSize: 8, bold: true, color: BLUE, letterSpacing: 3 }),
    text('{{issueDate}}', 70, 462, 260, { fontSize: 14, bold: true, color: INK }),
    line(70, 522, 190, INK, 0.7),
    text('Authorised signature', 70, 528, 190, { fontSize: 9, color: MUTED }),
    idText(300, 556, 230, SLATE),
    qr(704, 470, 92, INK),
  ]);
}

// ───────────────────────────── 6. Academic Classic (portrait) ─────────────────────────────
function academicClassic(): CertificateDesign {
  const BURG = '#6b1d2b';
  const GREEN = '#1f3a2e';
  const GOLD = '#a98534';
  const INK = '#2b2b2b';
  return design('portrait', '#fbf6e9', [
    ...rings(297, 420, [220, 200], '#f0e7cf', 1),
    rect(18, 18, 559, 806, { stroke: BURG, strokeWidth: 5 }),
    rect(30, 30, 535, 782, { stroke: GOLD, strokeWidth: 1.2 }),
    rect(38, 38, 519, 766, { stroke: GREEN, strokeWidth: 0.6 }),
    rect(18, 18, 20, 20, { fill: BURG }),
    rect(557, 18, 20, 20, { fill: BURG }),
    rect(18, 804, 20, 20, { fill: BURG }),
    rect(557, 804, 20, 20, { fill: BURG }),
    ellipse(257, 62, 80, 80, { fill: BURG }),
    ellipse(262, 67, 70, 70, { stroke: GOLD, strokeWidth: 1.5 }),
    logo(273, 78, 48, 48),
    text('{{institution}}', 60, 158, 475, {
      fontFamily: 'Times',
      fontSize: 21,
      bold: true,
      color: BURG,
      align: 'center',
      letterSpacing: 3,
      shrink: true,
    }),
    line(160, 196, 275, GOLD, 1.2),
    line(200, 200, 195, GOLD, 0.4),
    text('This is to certify that', 60, 216, 475, {
      fontFamily: 'Times',
      italic: true,
      fontSize: 14,
      color: INK,
      align: 'center',
    }),
    text('{{recipientName}}', 50, 242, 495, {
      fontFamily: 'Times',
      bold: true,
      italic: true,
      fontSize: 36,
      color: BURG,
      align: 'center',
      valign: 'middle',
      shrink: true,
    }),
    ...divider(297, 304, 70, 12, GOLD),
    text('having satisfactorily completed the prescribed course of study for', 110, 320, 375, {
      fontFamily: 'Times',
      fontSize: 13,
      color: GREEN,
      align: 'center',
      lines: 2,
      lineHeight: 1.3,
    }),
    text('{{title}}', 60, 366, 475, {
      fontFamily: 'Times',
      fontSize: 24,
      bold: true,
      color: INK,
      align: 'center',
      valign: 'middle',
      lines: 3,
      lineHeight: 1.15,
      shrink: true,
    }),
    text('{{grade}}', 60, 456, 475, {
      fontFamily: 'Times',
      italic: true,
      fontSize: 15,
      color: BURG,
      align: 'center',
    }),
    text('{{description}}', 90, 484, 415, {
      fontFamily: 'Times',
      fontSize: 11.5,
      color: '#4b5563',
      align: 'center',
      lines: 3,
      lineHeight: 1.35,
      shrink: true,
    }),
    text('Conferred on {{issueDate}}', 60, 548, 475, {
      fontFamily: 'Times',
      fontSize: 13,
      color: INK,
      align: 'center',
    }),
    ellipse(263, 594, 68, 68, { fill: BURG }),
    ellipse(268, 599, 58, 58, { stroke: GOLD, strokeWidth: 1.4 }),
    ellipse(277, 608, 40, 40, { stroke: GOLD, strokeWidth: 0.6 }),
    line(66, 700, 160, INK, 0.7),
    text('Registrar', 66, 706, 160, { fontFamily: 'Times', fontSize: 10, color: '#4b5563' }),
    line(369, 700, 160, INK, 0.7),
    text('Dean', 369, 706, 160, { fontFamily: 'Times', fontSize: 10, color: '#4b5563' }),
    idText(66, 780, 330, BURG),
    qr(455, 722, 76, BURG),
  ]);
}

// ───────────────────────────── 7. Tech Professional ─────────────────────────────
function techProfessional(): CertificateDesign {
  const CYAN = '#22d3ee';
  const GRID = '#16213a';
  const SLATE = '#94a3b8';
  return design('landscape', '#0b1020', [
    ...[80, 160, 240, 320, 400, 480].map((y) => rect(40, y, 760, 1, { fill: GRID })),
    ...[200, 400, 600].map((x) => rect(x, 40, 1, 520, { fill: GRID })),
    rect(0, 0, 10, 595, { fill: CYAN }),
    ...bracket(36, 36, 30, 2.5, CYAN, 'tl'),
    ...bracket(806, 559, 30, 2.5, CYAN, 'br'),
    text('{ CERTIFICATE }', 56, 52, 300, {
      fontFamily: 'Courier',
      fontSize: 13,
      bold: true,
      color: CYAN,
      letterSpacing: 2,
    }),
    logo(690, 44, 100, 56),
    text('{{institution}}', 56, 84, 560, { fontSize: 13, color: SLATE, shrink: true }),
    text('Awarded to', 56, 160, 300, { fontFamily: 'Courier', fontSize: 12, color: SLATE }),
    text('{{recipientName}}', 56, 184, 730, {
      fontSize: 46,
      bold: true,
      color: WHITE,
      lines: 2,
      lineHeight: 1.08,
      valign: 'middle',
      shrink: true,
    }),
    rect(56, 290, 90, 4, { fill: CYAN }),
    text('// successfully completed', 56, 308, 500, {
      fontFamily: 'Courier',
      fontSize: 12,
      color: CYAN,
    }),
    text('{{title}}', 56, 334, 730, {
      fontSize: 26,
      bold: true,
      color: '#e2e8f0',
      lines: 2,
      lineHeight: 1.15,
      shrink: true,
    }),
    text('{{grade}}', 56, 400, 400, {
      fontFamily: 'Courier',
      fontSize: 14,
      bold: true,
      color: '#a5b4fc',
    }),
    text('{{description}}', 56, 430, 600, {
      fontSize: 11,
      color: SLATE,
      lines: 2,
      lineHeight: 1.4,
      shrink: true,
    }),
    text('Issued {{issueDate}}', 56, 496, 300, {
      fontFamily: 'Courier',
      fontSize: 11,
      color: SLATE,
    }),
    text('Scan to verify', 706, 452, 104, {
      fontFamily: 'Courier',
      fontSize: 9,
      color: SLATE,
      align: 'center',
    }),
    idText(56, 548, 520, '#67e8f9'),
    qr(716, 468, 90, '#0b1020'),
  ]);
}

export type StarterCategory =
  'Classic' | 'Modern' | 'Minimal' | 'Corporate' | 'Premium' | 'Technology' | 'Academic';

export interface StarterTemplate {
  key: string;
  name: string;
  description: string;
  category: StarterCategory;
  /** True for the defaults every institution sees (the rest are gallery-only starters) */
  builtin: boolean;
  build: () => CertificateDesign;
}

export const STARTER_CATEGORIES: StarterCategory[] = [
  'Premium',
  'Academic',
  'Classic',
  'Modern',
  'Corporate',
  'Technology',
  'Minimal',
];

/** The designs, in the order they are shown. */
export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    key: 'royal-premium',
    name: 'Royal Premium',
    description: 'Navy, gold and ivory with layered borders. For awards and distinctions.',
    category: 'Premium',
    builtin: true,
    build: royalPremium,
  },
  {
    key: 'academic-classic',
    name: 'Academic Classic',
    description: 'Portrait university diploma in cream, burgundy and green with a seal.',
    category: 'Academic',
    builtin: true,
    build: academicClassic,
  },
  {
    key: 'classic',
    name: 'Classic',
    description: 'Formal centred landscape with a gold-and-navy frame.',
    category: 'Classic',
    builtin: true,
    build: classic,
  },
  {
    key: 'modern',
    name: 'Modern',
    description: 'Navy side panel, bold name and a teal accent.',
    category: 'Modern',
    builtin: true,
    build: modern,
  },
  {
    key: 'modern-corporate',
    name: 'Modern Corporate',
    description: 'Clean geometric layout for training, internships and skills.',
    category: 'Corporate',
    builtin: true,
    build: modernCorporate,
  },
  {
    key: 'minimal',
    name: 'Minimal',
    description: 'Portrait, quiet and typographic with generous space.',
    category: 'Minimal',
    builtin: true,
    build: minimal,
  },
  {
    key: 'tech-professional',
    name: 'Tech Professional',
    description: 'Dark, grid-lined layout with monospaced details.',
    category: 'Technology',
    builtin: false,
    build: techProfessional,
  },
];

/** Blank pages: only the mandatory QR code and certificate ID. */
export const BLANK_TEMPLATES: StarterTemplate[] = [
  {
    key: 'blank-landscape',
    name: 'Blank landscape',
    description: 'An empty landscape page.',
    category: 'Minimal',
    builtin: false,
    build: () =>
      design('landscape', WHITE, [idText(60, 548, 400, '#6b7280'), qr(722, 470, 84, '#0f1b3d')]),
  },
  {
    key: 'blank-portrait',
    name: 'Blank portrait',
    description: 'An empty portrait page.',
    category: 'Minimal',
    builtin: false,
    build: () =>
      design('portrait', WHITE, [idText(60, 790, 330, '#6b7280'), qr(451, 730, 84, '#0f1b3d')]),
  },
];

export const findStarter = (key: string) =>
  [...STARTER_TEMPLATES, ...BLANK_TEMPLATES].find((s) => s.key === key);

/**
 * A design built around an imported certificate image. The image is a locked, flattened
 * background; the recipient, title, date, certificate ID and QR code are live overlays.
 */
export function buildImportedDesign(input: {
  assetId: string;
  orientation: Orientation;
  fit: ImageElement['fit'];
}): CertificateDesign {
  const page = PAGE_SIZE[input.orientation];
  const landscape = input.orientation === 'landscape';
  const NAVY = '#0f1b3d';
  const bg = imageElementSchema.parse({
    id: 'background-1',
    name: 'Imported background',
    type: 'image',
    source: { kind: 'asset', assetId: input.assetId },
    x: 0,
    y: 0,
    w: page.w,
    h: page.h,
    locked: true,
    fit: input.fit,
    background: true,
  });
  const cx = landscape ? 61 : 40;
  const cw = landscape ? 720 : 515;
  const idEl = idText(60, landscape ? 548 : 790, landscape ? 420 : 330, '#111827');
  return design(input.orientation, WHITE, [
    bg,
    text('{{recipientName}}', cx, landscape ? 250 : 300, cw, {
      fontFamily: 'Times',
      italic: true,
      fontSize: 44,
      color: NAVY,
      align: 'center',
      valign: 'middle',
      shrink: true,
    }),
    text('{{title}}', cx + 20, landscape ? 330 : 390, cw - 40, {
      fontSize: 26,
      bold: true,
      color: '#1f2937',
      align: 'center',
      valign: 'middle',
      lines: 2,
      lineHeight: 1.15,
      shrink: true,
    }),
    text('Issued {{issueDate}}', cx + 60, landscape ? 410 : 480, cw - 120, {
      fontSize: 12,
      color: '#1f2937',
      align: 'center',
    }),
    { ...idEl, plate: true },
    qr(landscape ? 722 : 451, landscape ? 470 : 730, 84, NAVY),
  ]);
}
