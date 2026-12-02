import {
  PAGE_SIZE,
  fillTokens,
  fittedFontSize,
  type CertificateDesign,
  type DesignElement,
  type DesignField,
  type TextElement,
} from '@certichain/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { qrDataUrl } from '@/features/share/card';
import { elementStyle } from './geometry';

const CSS_FONT: Record<TextElement['fontFamily'], string> = {
  Helvetica: 'Helvetica, Arial, sans-serif',
  Times: '"Times New Roman", Times, serif',
  Courier: '"Courier New", Courier, monospace',
};

/** What the page shows for {{fields}}: clearly fake sample data, or the raw field markers. */
export type PreviewMode = 'sample' | 'fields';

export interface DesignContext {
  mode: PreviewMode;
  /** URL of the institution logo for preview, or null to show a labelled placeholder */
  /** What each field shows in sample mode (the design's sample values over the built-in ones) */
  values: Record<DesignField, string>;
  logoUrl: string | null;
  assetUrl: (id: string) => string;
}

const useQr = (color: string) => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void qrDataUrl('https://example.org/verify/CC-SAMP-LEXX-XXXX-XXXX', 300)
      .then((u) => alive && setUrl(u))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [color]);
  return url;
};

function Qr({ e }: { e: Extract<DesignElement, { type: 'qr' }> }) {
  const url = useQr(e.color);
  return (
    <div style={{ width: '100%', height: '100%', background: '#fff', position: 'relative' }}>
      {url && (
        <img
          src={url}
          alt=""
          draggable={false}
          style={{ position: 'absolute', left: 4, top: 4, width: e.w - 8, height: e.h - 8 }}
        />
      )}
    </div>
  );
}

function Body({ e, ctx }: { e: DesignElement; ctx: DesignContext }): ReactNode {
  if (e.type === 'text') {
    // sample mode fills the fields; field mode keeps the raw {{field}} markers visible
    const content = ctx.mode === 'sample' ? fillTokens(e.text, ctx.values) : e.text;
    const size = ctx.mode === 'sample' ? fittedFontSize(e, content) : e.fontSize;
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          overflow: 'hidden',
          fontFamily: CSS_FONT[e.fontFamily],
          fontSize: size,
          fontWeight: e.bold ? 700 : 400,
          fontStyle: e.italic ? 'italic' : 'normal',
          color: e.color,
          textAlign: e.align,
          letterSpacing: e.letterSpacing,
          lineHeight: `${size * e.lineHeight}px`,
          display: 'flex',
          flexDirection: 'column',
          justifyContent:
            e.valign === 'middle' ? 'center' : e.valign === 'bottom' ? 'flex-end' : 'flex-start',
          whiteSpace: 'pre-wrap',
          overflowWrap: 'break-word',
          background: e.plate ? 'rgba(255,255,255,0.88)' : undefined,
        }}
      >
        {content}
      </div>
    );
  }
  if (e.type === 'shape') {
    if (e.shape === 'line') {
      return (
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: '50%',
            height: e.strokeWidth || 1,
            transform: 'translateY(-50%)',
            background: e.stroke ?? e.fill ?? '#000',
          }}
        />
      );
    }
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          boxSizing: 'border-box',
          background: e.fill ?? 'transparent',
          border: e.stroke ? `${e.strokeWidth}px solid ${e.stroke}` : 'none',
          borderRadius: e.shape === 'ellipse' ? '50%' : e.radius,
        }}
      />
    );
  }
  if (e.type === 'image') {
    const src = e.source.kind === 'asset' ? ctx.assetUrl(e.source.assetId) : ctx.logoUrl;
    if (!src) {
      return (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'grid',
            placeItems: 'center',
            border: '1px dashed #9ca3af',
            color: '#6b7280',
            fontSize: 10,
            fontFamily: CSS_FONT.Helvetica,
            background: 'rgba(243,244,246,0.7)',
          }}
        >
          Institution logo
        </div>
      );
    }
    return (
      <img
        src={src}
        alt=""
        draggable={false}
        style={{
          width: '100%',
          height: '100%',
          objectFit: e.fit,
          objectPosition: `${e.focusX * 100}% ${e.focusY * 100}%`,
          display: 'block',
        }}
      />
    );
  }
  return <Qr e={e} />;
}

/** Static render of a design in PDF points, scaled by `zoom`. Shared by the editor and thumbnails. */
export function DesignView({
  design,
  ctx,
  zoom,
  children,
  label = 'Certificate preview',
}: {
  design: CertificateDesign;
  ctx: DesignContext;
  zoom: number;
  children?: ReactNode;
  label?: string;
}) {
  const page = PAGE_SIZE[design.orientation];
  return (
    <div
      role="img"
      aria-label={label}
      style={{ width: page.w * zoom, height: page.h * zoom, position: 'relative', flex: 'none' }}
    >
      <div
        style={{
          width: page.w,
          height: page.h,
          transform: `scale(${zoom})`,
          transformOrigin: 'top left',
          position: 'absolute',
          left: 0,
          top: 0,
          background: design.background,
          overflow: 'hidden',
        }}
      >
        {design.elements.map((e) => (
          <div key={e.id} style={elementStyle(e)} data-element={e.id}>
            <Body e={e} ctx={ctx} />
          </div>
        ))}
        {children}
      </div>
    </div>
  );
}

export { Body as ElementBody };
