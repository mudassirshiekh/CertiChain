import {
  DESIGN_FIELDS,
  FIELD_LABELS,
  FONT_FAMILIES,
  type DesignElement,
  type DesignField,
  sanitizeDesignText,
  tokensIn,
} from '@certichain/shared';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Italic,
  Pencil,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AlignTo } from './geometry';

type Patch = Partial<DesignElement>;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid grid-cols-1 gap-1 text-xs font-medium text-muted-foreground">
      {label}
      {children}
    </label>
  );
}

function Num({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  step?: number;
}) {
  // Keep what is being typed (including an empty field) until the person leaves the box,
  // so a number can be cleared and retyped
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Row label={label}>
      <Input
        type="number"
        value={draft ?? String(Number.isFinite(value) ? value : 0)}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = e.target.valueAsNumber;
          if (Number.isFinite(n)) onChange(n);
        }}
        onBlur={() => setDraft(null)}
        className="h-8"
      />
    </Row>
  );
}

function Color({
  label,
  value,
  onChange,
  clearable,
}: {
  label: string;
  value: string | null;
  onChange: (v: string | null) => void;
  clearable?: boolean;
}) {
  return (
    <Row label={label}>
      <span className="flex items-center gap-2">
        <input
          type="color"
          aria-label={label}
          value={value ?? '#ffffff'}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 w-12 cursor-pointer rounded border bg-background"
        />
        {clearable && (
          <label className="flex items-center gap-1 font-normal">
            <input
              type="checkbox"
              checked={value === null}
              onChange={(e) => onChange(e.target.checked ? null : '#ffffff')}
            />
            None
          </label>
        )}
      </span>
    </Row>
  );
}

const ALIGNS: { to: AlignTo; icon: typeof AlignLeft; label: string }[] = [
  { to: 'left', icon: AlignStartVertical, label: 'Align to page left' },
  { to: 'center', icon: AlignCenterVertical, label: 'Center on page horizontally' },
  { to: 'right', icon: AlignEndVertical, label: 'Align to page right' },
  { to: 'top', icon: AlignStartHorizontal, label: 'Align to page top' },
  { to: 'middle', icon: AlignCenterHorizontal, label: 'Center on page vertically' },
  { to: 'bottom', icon: AlignEndHorizontal, label: 'Align to page bottom' },
];

export function Properties({
  element: e,
  values,
  onChange,
  onAlign,
  onSample,
  onEditText,
  onConvert,
  onReplaceBackground,
}: {
  element: DesignElement | null;
  /** Sample value shown for each field in the preview */
  values: Record<DesignField, string>;
  onChange: (patch: Patch, mergeKey?: string) => void;
  onAlign: (to: AlignTo) => void;
  onSample: (field: DesignField, value: string) => void;
  onEditText: () => void;
  onConvert: () => void;
  onReplaceBackground: () => void;
}) {
  if (!e) {
    return (
      <p className="text-sm text-muted-foreground">
        Select an element on the page or in the layers list to edit it.
      </p>
    );
  }
  const k = (f: string) => `${e.id}-${f}`;
  return (
    <div className="grid grid-cols-1 gap-3">
      <Row label="Layer name">
        <Input
          value={e.name ?? ''}
          maxLength={60}
          onChange={(ev) => onChange({ name: ev.target.value }, k('name'))}
          className="h-8"
        />
      </Row>
      <div className="grid grid-cols-2 gap-2">
        <Num label="X" value={e.x} onChange={(x) => onChange({ x }, k('x'))} />
        <Num label="Y" value={e.y} onChange={(y) => onChange({ y }, k('y'))} />
        <Num
          label="Width"
          value={e.w}
          min={1}
          onChange={(w) => onChange({ w, ...(e.type === 'qr' ? { h: w } : {}) }, k('w'))}
        />
        <Num
          label="Height"
          value={e.h}
          min={1}
          onChange={(h) => onChange({ h, ...(e.type === 'qr' ? { w: h } : {}) }, k('h'))}
        />
      </div>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Align on page">
        {ALIGNS.map(({ to, icon: Icon, label }) => (
          <Button
            key={to}
            variant="outline"
            size="icon"
            className="size-8"
            aria-label={label}
            disabled={e.locked}
            onClick={() => onAlign(to)}
          >
            <Icon />
          </Button>
        ))}
      </div>

      {e.type === 'text' && (
        <>
          <Row label="Text">
            <textarea
              aria-label="Text"
              className="min-h-20 rounded-md border bg-background px-2 py-1.5 text-sm font-normal"
              value={e.text}
              maxLength={400}
              onChange={(ev) => onChange({ text: sanitizeDesignText(ev.target.value) }, k('text'))}
            />
          </Row>
          <Button variant="outline" size="sm" className="w-fit" onClick={onEditText}>
            <Pencil /> Edit text on canvas
          </Button>
          {tokensIn(e.text).length > 0 && (
            <fieldset className="grid grid-cols-1 gap-2 rounded-lg border p-2.5">
              <legend className="px-1 text-xs font-medium">Sample values (preview only)</legend>
              <p className="text-xs text-muted-foreground">
                These fill the page and the sample PDF. Real certificates always use the recipient’s
                own details.
              </p>
              {tokensIn(e.text).map((f) => (
                <Row key={f} label={FIELD_LABELS[f]}>
                  <Input
                    aria-label={`Sample ${FIELD_LABELS[f]}`}
                    value={values[f]}
                    maxLength={120}
                    disabled={f === 'code'}
                    title={
                      f === 'code'
                        ? 'Certificate IDs are generated for each certificate'
                        : undefined
                    }
                    onChange={(ev) => onSample(f, sanitizeDesignText(ev.target.value, 120))}
                    className="h-8"
                  />
                </Row>
              ))}
              <Button
                variant="outline"
                size="sm"
                className="w-fit"
                disabled={tokensIn(e.text).includes('code')}
                title={
                  tokensIn(e.text).includes('code')
                    ? 'The certificate ID must stay dynamic'
                    : undefined
                }
                onClick={onConvert}
              >
                Convert to static text…
              </Button>
            </fieldset>
          )}
          <Row label="Insert a field">
            <select
              aria-label="Insert a field"
              className="h-8 rounded-md border bg-background px-2 text-sm font-normal"
              value=""
              onChange={(ev) => {
                if (!ev.target.value) return;
                onChange({ text: `${e.text}{{${ev.target.value as DesignField}}}`.slice(0, 400) });
              }}
            >
              <option value="">Choose a field…</option>
              {DESIGN_FIELDS.map((f) => (
                <option key={f} value={f}>
                  {FIELD_LABELS[f]}
                </option>
              ))}
            </select>
          </Row>
          <div className="grid grid-cols-2 gap-2">
            <Row label="Font">
              <select
                aria-label="Font"
                className="h-8 rounded-md border bg-background px-2 text-sm font-normal"
                value={e.fontFamily}
                onChange={(ev) =>
                  onChange({ fontFamily: ev.target.value as (typeof FONT_FAMILIES)[number] })
                }
              >
                {FONT_FAMILIES.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            </Row>
            <Num
              label="Size"
              value={e.fontSize}
              min={6}
              max={140}
              onChange={(fontSize) => onChange({ fontSize }, k('size'))}
            />
            <Num
              label="Letter spacing"
              value={e.letterSpacing}
              min={-2}
              max={30}
              step={0.5}
              onChange={(letterSpacing) => onChange({ letterSpacing }, k('ls'))}
            />
            <Num
              label="Line height"
              value={e.lineHeight}
              min={0.8}
              max={3}
              step={0.1}
              onChange={(lineHeight) => onChange({ lineHeight }, k('lh'))}
            />
          </div>
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Text style">
            <Button
              variant={e.bold ? 'default' : 'outline'}
              size="icon"
              className="size-8"
              aria-label="Bold"
              aria-pressed={e.bold}
              onClick={() => onChange({ bold: !e.bold })}
            >
              <Bold />
            </Button>
            <Button
              variant={e.italic ? 'default' : 'outline'}
              size="icon"
              className="size-8"
              aria-label="Italic"
              aria-pressed={e.italic}
              onClick={() => onChange({ italic: !e.italic })}
            >
              <Italic />
            </Button>
            {(['left', 'center', 'right'] as const).map((a) => {
              const Icon = a === 'left' ? AlignLeft : a === 'center' ? AlignCenter : AlignRight;
              return (
                <Button
                  key={a}
                  variant={e.align === a ? 'default' : 'outline'}
                  size="icon"
                  className="size-8"
                  aria-label={`Text ${a}`}
                  aria-pressed={e.align === a}
                  onClick={() => onChange({ align: a })}
                >
                  <Icon />
                </Button>
              );
            })}
          </div>
          <Color
            label="Text color"
            value={e.color}
            onChange={(v) => v && onChange({ color: v }, k('color'))}
          />
          <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <input
              type="checkbox"
              checked={e.plate}
              onChange={(ev) => onChange({ plate: ev.target.checked })}
            />
            Readable backing (white behind the text)
          </label>
        </>
      )}

      {e.type === 'shape' && (
        <>
          <Row label="Shape">
            <select
              aria-label="Shape"
              className="h-8 rounded-md border bg-background px-2 text-sm font-normal"
              value={e.shape}
              onChange={(ev) => onChange({ shape: ev.target.value as 'rect' | 'ellipse' | 'line' })}
            >
              <option value="rect">Rectangle (also borders)</option>
              <option value="ellipse">Ellipse</option>
              <option value="line">Line</option>
            </select>
          </Row>
          <Color
            label="Fill"
            value={e.fill}
            clearable
            onChange={(fill) => onChange({ fill }, k('fill'))}
          />
          <Color
            label="Outline"
            value={e.stroke}
            clearable
            onChange={(stroke) => onChange({ stroke }, k('stroke'))}
          />
          <div className="grid grid-cols-2 gap-2">
            <Num
              label="Outline width"
              value={e.strokeWidth}
              min={0}
              max={24}
              step={0.5}
              onChange={(strokeWidth) => onChange({ strokeWidth }, k('sw'))}
            />
            {e.shape === 'rect' && (
              <Num
                label="Corner radius"
                value={e.radius}
                min={0}
                max={200}
                onChange={(radius) => onChange({ radius }, k('radius'))}
              />
            )}
          </div>
        </>
      )}

      {e.type === 'image' && (
        <>
          {e.background && (
            <div role="note" className="grid gap-1 rounded-lg border bg-muted/40 p-2.5 text-xs">
              <p className="font-medium">Imported background</p>
              <p className="text-muted-foreground">
                Your uploaded design is flattened into one picture, so its text and shapes cannot be
                edited one by one. Add your own text, fields, signature, certificate ID and QR code
                on top. It is locked so you do not move it by accident: use Unlock in the layers
                list to move or resize it.
              </p>
              <Button variant="outline" size="sm" className="w-fit" onClick={onReplaceBackground}>
                Replace background…
              </Button>
            </div>
          )}
          <Row label="Fit">
            <select
              aria-label="Fit"
              className="h-8 rounded-md border bg-background px-2 text-sm font-normal"
              value={e.fit}
              onChange={(ev) => onChange({ fit: ev.target.value as 'contain' | 'cover' | 'fill' })}
            >
              <option value="contain">Fit: show the whole image</option>
              <option value="cover">Fill: cover the page and crop the edges</option>
              <option value="fill">Stretch: match the page exactly</option>
            </select>
          </Row>
          {e.fit === 'cover' && (
            <div className="grid grid-cols-2 gap-2">
              <Row label="Crop: left to right">
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  aria-label="Crop position horizontal"
                  value={e.focusX}
                  onChange={(ev) => onChange({ focusX: Number(ev.target.value) }, k('fx'))}
                />
              </Row>
              <Row label="Crop: top to bottom">
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  aria-label="Crop position vertical"
                  value={e.focusY}
                  onChange={(ev) => onChange({ focusY: Number(ev.target.value) }, k('fy'))}
                />
              </Row>
            </div>
          )}
        </>
      )}

      {e.type === 'qr' && (
        <>
          <Color
            label="QR color"
            value={e.color}
            onChange={(v) => v && onChange({ color: v }, k('qr'))}
          />
          <p className="text-xs text-muted-foreground">
            The verification QR code is required. It is printed on a white plate so it stays
            scannable, and must be at least 64 points wide.
          </p>
        </>
      )}
    </div>
  );
}
