import {
  fillTokens,
  fittedFontSize,
  type CertificateDesign,
  type DesignElement,
  type DesignField,
  type TextElement,
} from '@certichain/shared';
import { Ellipse, Font, Image, Line, Svg, Text, View } from '@react-pdf/renderer';

// Names and titles must never be broken with hyphens ("Distrib-uted")
Font.registerHyphenationCallback((word) => [word]);

export interface DesignInputs {
  design: CertificateDesign;
  /** Values for {{field}} tokens (already formatted) */
  values: Partial<Record<DesignField, string | null>>;
  institutionLogo: { data: Buffer; format: 'png' | 'jpg' } | null;
  assets: Record<string, { data: Buffer; format: 'png' | 'jpg' }>;
  /** QR code data URLs by element id (each drawn in its own colour) */
  qr: Record<string, string>;
}

const FONT_FILES = {
  Helvetica: ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique'],
  Times: ['Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic'],
  Courier: ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique'],
} as const;

/** Index: normal 0, bold 1, italic 2, bold italic 3 */
const fontFor = (t: TextElement) =>
  FONT_FILES[t.fontFamily][t.bold ? (t.italic ? 3 : 1) : t.italic ? 2 : 0];

const box = (e: DesignElement) => ({
  position: 'absolute' as const,
  left: e.x,
  top: e.y,
  width: e.w,
  height: e.h,
});

function Element({ e, inputs }: { e: DesignElement; inputs: DesignInputs }) {
  if (e.type === 'text') {
    const content = fillTokens(e.text, inputs.values);
    const size = fittedFontSize(e, content);
    return (
      <View
        style={{
          ...box(e),
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          justifyContent:
            e.valign === 'middle' ? 'center' : e.valign === 'bottom' ? 'flex-end' : 'flex-start',
          ...(e.plate ? { backgroundColor: 'rgba(255,255,255,0.88)' } : {}),
        }}
      >
        <Text
          style={{
            fontFamily: fontFor(e),
            fontSize: size,
            color: e.color,
            textAlign: e.align,
            letterSpacing: e.letterSpacing,
            lineHeight: `${(size * e.lineHeight).toFixed(2)}pt`,
          }}
        >
          {content}
        </Text>
      </View>
    );
  }
  if (e.type === 'shape') {
    if (e.shape === 'line') {
      const sw = e.strokeWidth || 1;
      return (
        <Svg style={box(e)} width={e.w} height={e.h}>
          <Line
            x1={0}
            y1={e.h / 2}
            x2={e.w}
            y2={e.h / 2}
            stroke={e.stroke ?? e.fill ?? '#000000'}
            strokeWidth={sw}
          />
        </Svg>
      );
    }
    if (e.shape === 'ellipse') {
      const inset = e.stroke ? e.strokeWidth / 2 : 0;
      return (
        <Svg style={box(e)} width={e.w} height={e.h}>
          <Ellipse
            cx={e.w / 2}
            cy={e.h / 2}
            rx={Math.max(e.w / 2 - inset, 0)}
            ry={Math.max(e.h / 2 - inset, 0)}
            fill={e.fill ?? 'none'}
            stroke={e.stroke ?? 'none'}
            strokeWidth={e.stroke ? e.strokeWidth : 0}
          />
        </Svg>
      );
    }
    return (
      <View
        style={{
          ...box(e),
          backgroundColor: e.fill ?? undefined,
          borderWidth: e.stroke ? e.strokeWidth : 0,
          borderColor: e.stroke ?? undefined,
          borderStyle: 'solid',
          borderRadius: e.radius,
        }}
      />
    );
  }
  if (e.type === 'image') {
    const src =
      e.source.kind === 'institutionLogo'
        ? inputs.institutionLogo
        : (inputs.assets[e.source.assetId] ?? null);
    if (!src) return null;
    return (
      <Image
        src={src}
        style={{
          ...box(e),
          objectFit: e.fit,
          objectPositionX: `${Math.round(e.focusX * 100)}%`,
          objectPositionY: `${Math.round(e.focusY * 100)}%`,
        }}
      />
    );
  }
  // QR: always on a white plate so it stays scannable on any background
  const url = inputs.qr[e.id];
  return (
    <View style={{ ...box(e), backgroundColor: '#ffffff' }}>
      {url && (
        <Image
          src={url}
          style={{ position: 'absolute', left: 4, top: 4, width: e.w - 8, height: e.h - 8 }}
        />
      )}
    </View>
  );
}

export function DesignedLayout({ inputs }: { inputs: DesignInputs }) {
  return (
    <View
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
        backgroundColor: inputs.design.background,
      }}
    >
      {inputs.design.elements.map((e) => (
        <Element key={e.id} e={e} inputs={inputs} />
      ))}
    </View>
  );
}
