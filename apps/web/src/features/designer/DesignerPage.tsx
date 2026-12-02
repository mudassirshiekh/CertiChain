import {
  DESIGN_LIMITS,
  FIELD_LABELS,
  PAGE_SIZE,
  designBaseSchema,
  designSchema,
  fillTokens,
  sampleValuesFor,
  singleToken,
  tokensIn,
  type CertificateDesign,
  type DesignElement,
  type DesignField,
} from '@certichain/shared';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Copy,
  Eye,
  Maximize2,
  Minimize2,
  RotateCcw,
  ImagePlus,
  Lock,
  LockOpen,
  Minus,
  Plus,
  QrCode,
  Redo2,
  Save,
  Shapes,
  Trash2,
  Type,
  Undo2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { ErrorState, Panel } from '@/components/page';
import { Pill } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/features/auth/auth';
import {
  useSaveTemplate,
  useTemplate,
  useUploadAsset,
  useUploadBackground,
} from '@/features/templates/api';
import { openTemplatePreview } from '@/features/templates/preview';
import { errorMessage } from '@/lib/api';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Canvas, type InlineEdit } from './Canvas';
import { ImportError, detectOrientation, prepareImport } from './importBackground';
import { type DesignContext, type PreviewMode } from './DesignView';
import { alignToPage, changeOrientation, clampToPage, labelOf, type AlignTo } from './geometry';
import { initHistory, push, redo, undo, type History } from './history';
import { Properties } from './Properties';

const rid = () => Math.random().toString(36).slice(2, 8);
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5];

function Editor({
  templateId,
  initialName,
  initial,
  version,
}: {
  templateId: string;
  initialName: string;
  initial: CertificateDesign;
  version: number;
}) {
  const { institution } = useAuth();
  const save = useSaveTemplate();
  const upload = useUploadAsset();
  const uploadBg = useUploadBackground();
  const bgFileRef = useRef<HTMLInputElement>(null);
  const [full, setFull] = useState(false);
  const [h, setH] = useState<History>(() => initHistory(initial));
  const [saved, setSaved] = useState(JSON.stringify(initial));
  const [name, setName] = useState(initialName);
  const [savedName, setSavedName] = useState(initialName);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<PreviewMode>('sample');
  const [zoomSetting, setZoomSetting] = useState<number | 'fit'>('fit');
  const [boxWidth, setBoxWidth] = useState(900);
  const [ver, setVer] = useState(version);
  const box = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const design = h.present;
  const page = PAGE_SIZE[design.orientation];

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxWidth(el.clientWidth));
    ro.observe(el);
    setBoxWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const fit = Math.max(0.25, Math.min(1.5, (boxWidth - 24) / page.w));
  const zoom = zoomSetting === 'fit' ? fit : zoomSetting;

  const dirty = JSON.stringify(design) !== saved || name !== savedName;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const commit = useCallback((next: CertificateDesign, mergeKey?: string) => {
    setH((cur) => push(cur, next, mergeKey ?? null));
  }, []);
  const update = (id: string, patch: Partial<DesignElement>, mergeKey?: string) => {
    commit(
      {
        ...design,
        elements: design.elements.map((e) =>
          e.id === id ? ({ ...e, ...patch } as DesignElement) : e,
        ),
      },
      mergeKey,
    );
  };

  const issues = useMemo(() => {
    const r = designSchema.safeParse(design);
    return r.success ? [] : [...new Set(r.error.issues.map((i) => i.message))];
  }, [design]);

  const selected = design.elements.find((e) => e.id === selectedId) ?? null;
  // Inline editing: either the template text itself, or (for a field such as {{recipientName}})
  // the sample value of that field. The field binding is never touched by a sample edit.
  const [editing, setEditing] = useState<
    (InlineEdit & { mode: 'text' | 'sample'; field?: DesignField; original: string }) | null
  >(null);
  const [convertId, setConvertId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const sampleBase = sampleValuesFor(design);
  const values: Record<DesignField, string> =
    editing?.mode === 'sample' && editing.field
      ? { ...sampleBase, [editing.field]: editing.value }
      : sampleBase;
  const liveSelected =
    selected && selected.type === 'text' && editing?.mode === 'text' && editing.id === selected.id
      ? { ...selected, text: editing.value }
      : selected;

  const ctx: DesignContext = {
    mode,
    values,
    logoUrl: institution?.logoMimeType ? '/api/institution/logo' : null,
    assetUrl: (id) => `/api/templates/assets/${id}`,
  };

  function startEdit(id: string) {
    const el = design.elements.find((e) => e.id === id);
    if (!el || el.type !== 'text' || el.locked || editing) return;
    setSelectedId(id);
    setNotice(null);
    const field = singleToken(el.text);
    if (mode === 'sample' && field && field !== 'code') {
      const value = sampleBase[field];
      setEditing({
        id,
        mode: 'sample',
        field,
        value,
        original: value,
        maxLength: 120,
        singleLine: field !== 'description',
        fit: true,
        label: `Sample value for ${FIELD_LABELS[field]}`,
      });
    } else {
      setEditing({
        id,
        mode: 'text',
        value: el.text,
        original: el.text,
        maxLength: DESIGN_LIMITS.maxTextLength,
        singleLine: false,
        label: 'Text',
      });
    }
  }
  function commitEdit() {
    const e = editing;
    setEditing(null);
    if (!e || e.value === e.original) return;
    if (e.mode === 'sample' && e.field) {
      const samples = { ...design.samples };
      samples[e.field as Exclude<DesignField, 'code'>] = e.value;
      commit({ ...design, samples }, `sample-${e.field}`);
    } else {
      const before = tokensIn(e.original);
      const after = tokensIn(e.value);
      update(e.id, { text: e.value } as Partial<DesignElement>);
      const removed = before.filter((f) => !after.includes(f));
      if (removed.length) {
        setNotice(
          `This text no longer uses: ${removed.map((f) => FIELD_LABELS[f]).join(', ')}. Undo to bring it back.`,
        );
      }
    }
  }
  function convertToStatic(id: string) {
    const el = design.elements.find((e) => e.id === id);
    if (!el || el.type !== 'text' || tokensIn(el.text).includes('code')) return;
    update(id, { text: fillTokens(el.text, sampleBase) } as Partial<DesignElement>);
    setConvertId(null);
    setNotice('Converted to static text. It now prints the same words on every certificate.');
  }

  function add(el: DesignElement) {
    commit({ ...design, elements: [...design.elements, el] });
    setSelectedId(el.id);
  }
  const addText = () =>
    add({
      id: `text-${rid()}`,
      type: 'text',
      text: 'New text',
      x: 100,
      y: 100,
      w: 300,
      h: 40,
      locked: false,
      fontFamily: 'Helvetica',
      fontSize: 18,
      bold: false,
      italic: false,
      color: '#1f2937',
      align: 'left',
      letterSpacing: 0,
      lineHeight: 1.2,
      plate: false,
      valign: 'top',
      shrink: false,
    });
  const addShape = () =>
    add({
      id: `shape-${rid()}`,
      type: 'shape',
      shape: 'rect',
      x: 100,
      y: 100,
      w: 200,
      h: 100,
      locked: false,
      fill: null,
      stroke: '#0f1b3d',
      strokeWidth: 2,
      radius: 0,
    });
  const addQr = () =>
    add({
      id: `qr-${rid()}`,
      type: 'qr',
      x: page.w - 120,
      y: page.h - 120,
      w: 84,
      h: 84,
      locked: false,
      color: '#0f1b3d',
    });
  const addLogo = () =>
    add({
      id: `logo-${rid()}`,
      type: 'image',
      source: { kind: 'institutionLogo' },
      x: 60,
      y: 40,
      w: 100,
      h: 64,
      locked: false,
      fit: 'contain',
      focusX: 0.5,
      focusY: 0.5,
      background: false,
    });

  function onFile(file: File | undefined) {
    if (fileRef.current) fileRef.current.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      return toast.error('Only PNG and JPEG images can be used.');
    }
    if (file.size > 300 * 1024) return toast.error('Images must be 300 KB or smaller.');
    upload.mutate(file, {
      onSuccess: (a) =>
        add({
          id: `image-${rid()}`,
          type: 'image',
          source: { kind: 'asset', assetId: a.id },
          x: 100,
          y: 100,
          w: 140,
          h: 90,
          locked: false,
          fit: 'contain',
          focusX: 0.5,
          focusY: 0.5,
          background: false,
        }),
      onError: (e) => toast.error(errorMessage(e)),
    });
  }

  function addField(f: DesignField) {
    const long = f === 'description';
    add({
      id: `text-${rid()}`,
      type: 'text',
      text: `{{${f}}}`,
      x: 100,
      y: 100,
      w: long ? 400 : 320,
      h: long ? 60 : 36,
      locked: false,
      fontFamily: 'Helvetica',
      fontSize: 18,
      bold: false,
      italic: false,
      color: '#1f2937',
      align: 'left',
      letterSpacing: 0,
      lineHeight: 1.2,
      plate: false,
      valign: 'top',
      shrink: false,
    });
  }

  /** Swaps the imported background for another image, keeping every overlay. */
  async function replaceBackground(file: File | undefined) {
    if (bgFileRef.current) bgFileRef.current.value = '';
    if (!file) return;
    try {
      const p = await prepareImport(file);
      const asset = await uploadBg.mutateAsync(p.blob);
      const orientation = detectOrientation(p.width, p.height);
      const next = changeOrientation(design, orientation);
      const pageSize = PAGE_SIZE[orientation];
      commit({
        ...next,
        elements: next.elements.map((e) =>
          e.type === 'image' && e.background
            ? {
                ...e,
                source: { kind: 'asset' as const, assetId: asset.id },
                x: 0,
                y: 0,
                w: pageSize.w,
                h: pageSize.h,
              }
            : e,
        ),
      });
      toast.success(
        orientation === design.orientation
          ? 'Background replaced'
          : `Background replaced; the page is now ${orientation}`,
      );
    } catch (e) {
      toast.error(e instanceof ImportError ? e.message : errorMessage(e));
    }
  }

  function duplicate(id: string) {
    const src = design.elements.find((e) => e.id === id);
    if (!src) return;
    const r = clampToPage({ x: src.x + 12, y: src.y + 12, w: src.w, h: src.h }, design.orientation);
    add({
      ...src,
      ...r,
      id: `${src.type}-${rid()}`,
      name: src.name ? `${src.name} copy` : undefined,
    });
  }
  function remove(id: string) {
    commit({ ...design, elements: design.elements.filter((e) => e.id !== id) });
    setSelectedId(null);
  }
  function reorder(id: string, dir: 1 | -1) {
    const i = design.elements.findIndex((e) => e.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= design.elements.length) return;
    const els = [...design.elements];
    [els[i], els[j]] = [els[j]!, els[i]!];
    commit({ ...design, elements: els });
  }

  function onKey(ev: KeyboardEvent) {
    if (editing) return; // typing owns the keyboard: no shortcuts while editing text
    const mod = ev.ctrlKey || ev.metaKey;
    if (!mod) return;
    const key = ev.key.toLowerCase();
    const inField = (ev.target as HTMLElement).matches('input, textarea, select');
    if (key === 'z' && !inField) {
      ev.preventDefault();
      setH((c) => (ev.shiftKey ? redo(c) : undo(c)));
    } else if (key === 'y' && !inField) {
      ev.preventDefault();
      setH((c) => redo(c));
    }
  }

  function doSave() {
    save.mutate(
      { id: templateId, input: { name, design } },
      {
        onSuccess: (t) => {
          setSaved(JSON.stringify(design));
          setSavedName(name);
          setVer(t.version);
          toast.success('Design saved');
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  }

  return (
    <div
      className={
        full
          ? 'fixed inset-0 z-50 grid grid-cols-1 content-start gap-4 overflow-auto bg-background p-4'
          : 'grid grid-cols-1 gap-4'
      }
      data-fullscreen={full || undefined}
      onKeyDown={onKey}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" asChild>
          <Link to="/templates">
            <ArrowLeft /> Templates
          </Link>
        </Button>
        <Input
          aria-label="Template name"
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
          className="h-9 w-full sm:w-56"
        />
        <span className="text-xs text-muted-foreground">Version {ver}</span>
        <Pill tone={dirty ? 'amber' : 'teal'}>
          {dirty ? 'Unsaved changes' : 'All changes saved'}
        </Pill>
        <div className="flex max-w-full flex-wrap items-center gap-1.5 sm:ml-auto">
          <Button
            variant="outline"
            size="sm"
            aria-pressed={full}
            onClick={() => setFull((f) => !f)}
          >
            {full ? <Minimize2 /> : <Maximize2 />} {full ? 'Exit full screen' : 'Full screen'}
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Undo"
            disabled={!h.past.length}
            onClick={() => setH(undo)}
          >
            <Undo2 />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Redo"
            disabled={!h.future.length}
            onClick={() => setH(redo)}
          >
            <Redo2 />
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={dirty}
            title={dirty ? 'Save first to preview the PDF' : undefined}
            onClick={() => void openTemplatePreview(templateId)}
          >
            <Eye /> Preview PDF
          </Button>
          <Button
            size="sm"
            disabled={!dirty || save.isPending || issues.length > 0}
            onClick={doSave}
          >
            <Save /> {save.isPending ? 'Saving…' : 'Save design'}
          </Button>
        </div>
      </div>

      {notice && (
        <p
          role="status"
          className="flex items-start justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm"
        >
          <span>{notice}</span>
          <button type="button" className="text-xs underline" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </p>
      )}
      {issues.length > 0 && (
        <ul
          role="alert"
          className="list-disc rounded-lg border bg-amber-soft py-2 pr-3 pl-7 text-sm"
        >
          {issues.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="grid min-w-0 grid-cols-1 content-start gap-3">
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="toolbar"
            aria-label="Add and view"
          >
            <Button variant="outline" size="sm" onClick={addText}>
              <Type /> Text
            </Button>
            <Button variant="outline" size="sm" onClick={addShape}>
              <Shapes /> Shape / border
            </Button>
            <Button variant="outline" size="sm" onClick={addLogo}>
              <ImagePlus /> Logo
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={upload.isPending}
              onClick={() => fileRef.current?.click()}
            >
              <ImagePlus /> {upload.isPending ? 'Uploading…' : 'Image'}
            </Button>
            <Button variant="outline" size="sm" onClick={addQr}>
              <QrCode /> QR code
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg"
              className="sr-only"
              aria-label="Upload image"
              onChange={(e) => onFile(e.target.files?.[0])}
            />
            <input
              ref={bgFileRef}
              type="file"
              accept="image/png,image/jpeg,application/pdf,.png,.jpg,.jpeg,.pdf"
              className="sr-only"
              aria-label="Replace background file"
              onChange={(e) => void replaceBackground(e.target.files?.[0])}
            />
            <select
              aria-label="Add a dynamic field"
              className="h-8 rounded-md border bg-background px-2 text-sm"
              value=""
              onChange={(e) => {
                if (e.target.value) addField(e.target.value as DesignField);
              }}
            >
              <option value="">Add a field…</option>
              {(Object.keys(FIELD_LABELS) as DesignField[]).map((f) => (
                <option key={f} value={f}>
                  {FIELD_LABELS[f]}
                </option>
              ))}
            </select>
            <span className="mx-1 h-5 w-px bg-border" aria-hidden />
            <Button
              variant={design.orientation === 'landscape' ? 'default' : 'outline'}
              size="sm"
              aria-pressed={design.orientation === 'landscape'}
              onClick={() => commit(changeOrientation(design, 'landscape'))}
            >
              Landscape
            </Button>
            <Button
              variant={design.orientation === 'portrait' ? 'default' : 'outline'}
              size="sm"
              aria-pressed={design.orientation === 'portrait'}
              onClick={() => commit(changeOrientation(design, 'portrait'))}
            >
              Portrait
            </Button>
            <span className="mx-1 h-5 w-px bg-border" aria-hidden />
            <Button
              variant="outline"
              size="icon"
              className="size-8"
              aria-label="Zoom out"
              onClick={() =>
                setZoomSetting(ZOOMS.filter((z) => z < zoom - 0.01).at(-1) ?? ZOOMS[0]!)
              }
            >
              <Minus />
            </Button>
            <span className="w-12 text-center text-xs tabular-nums" aria-live="polite">
              {Math.round(zoom * 100)}%
            </span>
            <Button
              variant="outline"
              size="icon"
              className="size-8"
              aria-label="Zoom in"
              onClick={() => setZoomSetting(ZOOMS.find((z) => z > zoom + 0.01) ?? ZOOMS.at(-1)!)}
            >
              <Plus />
            </Button>
            <Button
              variant={zoomSetting === 'fit' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setZoomSetting('fit')}
            >
              Fit
            </Button>
            <span className="mx-1 h-5 w-px bg-border" aria-hidden />
            <label className="flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={mode === 'sample'}
                onChange={(e) => setMode(e.target.checked ? 'sample' : 'fields')}
              />
              Show sample data
            </label>
          </div>
          <p className="text-xs text-muted-foreground">
            {mode === 'sample'
              ? 'Sample data: fake names and dates for preview only. Real certificates use the recipient’s details.'
              : 'Showing field markers such as {{recipientName}}.'}{' '}
            Arrow keys nudge the selected element (Shift = 10), Ctrl+D duplicates, Delete removes,
            Ctrl+Z undoes, hold Alt while dragging to turn snapping off.
          </p>
          <div
            ref={box}
            className="overflow-auto rounded-xl border bg-muted/40 p-3"
            style={{ maxHeight: '75vh' }}
          >
            <Canvas
              design={design}
              ctx={ctx}
              zoom={zoom}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onCommit={commit}
              onDuplicate={duplicate}
              onDelete={remove}
              editing={editing}
              onStartEdit={startEdit}
              onEditChange={(value) => setEditing((c) => (c ? { ...c, value } : c))}
              onEditCommit={commitEdit}
              onEditCancel={() => setEditing(null)}
            />
          </div>
        </div>

        <div className="grid min-w-0 grid-cols-1 content-start gap-4">
          <Panel title="Page" bodyClassName="grid grid-cols-1 gap-2 p-3">
            <label className="grid grid-cols-1 gap-1 text-xs font-medium text-muted-foreground">
              Background
              <input
                type="color"
                aria-label="Background color"
                value={design.background}
                onChange={(e) => commit({ ...design, background: e.target.value }, 'background')}
                className="h-8 w-12 cursor-pointer rounded border bg-background"
              />
            </label>
            <Button
              variant="outline"
              size="sm"
              className="w-fit"
              disabled={Object.keys(design.samples).length === 0}
              onClick={() => {
                commit({ ...design, samples: {} });
                toast.success('Sample values reset to the defaults');
              }}
            >
              <RotateCcw /> Reset sample values
            </Button>
          </Panel>
          <Panel title={selected ? labelOf(selected) : 'Properties'} bodyClassName="p-3">
            <Properties
              element={liveSelected}
              values={values}
              onSample={(field, value) => {
                if (field === 'code') return;
                const samples = { ...design.samples };
                samples[field] = value; // an empty sample stays empty; it does not snap back
                commit({ ...design, samples }, `sample-${field}`);
              }}
              onEditText={() => selected && startEdit(selected.id)}
              onConvert={() => selected && setConvertId(selected.id)}
              onReplaceBackground={() => bgFileRef.current?.click()}
              onChange={(patch, key) => selected && update(selected.id, patch, key)}
              onAlign={(to: AlignTo) =>
                selected &&
                update(
                  selected.id,
                  alignToPage(selected, to, design.orientation) as Partial<DesignElement>,
                )
              }
            />
          </Panel>
          <Panel title="Layers" description="Top of the list is in front." bodyClassName="p-2">
            {design.elements.length === 0 ? (
              <p className="p-2 text-sm text-muted-foreground">Nothing on the page yet.</p>
            ) : (
              <ul aria-label="Layers" className="grid grid-cols-1 gap-1">
                {[...design.elements].reverse().map((e) => (
                  <li
                    key={e.id}
                    className={`flex items-center gap-1 rounded-md border px-1.5 py-1 text-sm ${e.id === selectedId ? 'border-teal bg-teal-soft' : ''}`}
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left"
                      aria-pressed={e.id === selectedId}
                      onClick={() => setSelectedId(e.id)}
                    >
                      {labelOf(e)}
                    </button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      aria-label={`Bring ${labelOf(e)} forward`}
                      onClick={() => reorder(e.id, 1)}
                    >
                      <ArrowUp />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      aria-label={`Send ${labelOf(e)} backward`}
                      onClick={() => reorder(e.id, -1)}
                    >
                      <ArrowDown />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      aria-label={`${e.locked ? 'Unlock' : 'Lock'} ${labelOf(e)}`}
                      aria-pressed={e.locked}
                      onClick={() => update(e.id, { locked: !e.locked })}
                    >
                      {e.locked ? <Lock /> : <LockOpen />}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      aria-label={`Duplicate ${labelOf(e)}`}
                      onClick={() => duplicate(e.id)}
                    >
                      <Copy />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      aria-label={`Delete ${labelOf(e)}`}
                      onClick={() => remove(e.id)}
                    >
                      <Trash2 />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
      <ConfirmDialog
        open={convertId !== null}
        onOpenChange={(o) => !o && setConvertId(null)}
        title="Convert to static text?"
        description="This text will print exactly as shown on every certificate. Dynamic fields in it, such as the recipient's name, will no longer be filled in automatically. You can undo this right after."
        confirmLabel="Convert to static text"
        destructive
        onConfirm={() => convertId && convertToStatic(convertId)}
      />
    </div>
  );
}

export function DesignerPage() {
  const { id = '' } = useParams();
  const query = useTemplate(id);
  if (query.isLoading) return <Skeleton className="h-96 rounded-xl" aria-label="Loading" />;
  if (query.isError || !query.data) {
    return (
      <ErrorState
        error={query.error}
        title="Template not found"
        onRetry={() => void query.refetch()}
      />
    );
  }
  const t = query.data;
  // Opened leniently: older designs always open; any problem is listed and blocks saving
  const parsed = t.layout === 'CUSTOM' ? designBaseSchema.safeParse(t.design) : null;
  if (!parsed?.success) {
    return (
      <div className="grid grid-cols-1 gap-3">
        <p role="alert" className="rounded-lg border bg-amber-soft px-3 py-2 text-sm">
          Only custom designs can be edited here. Use “Custom design” on the Templates page to start
          from a starter, or duplicate this template.
        </p>
        <Link to="/templates" className="text-sm underline underline-offset-4">
          Back to templates
        </Link>
      </div>
    );
  }
  return (
    <Editor
      key={`${t.id}-${t.version}`}
      templateId={t.id}
      initialName={t.name}
      initial={parsed.data}
      version={t.version}
    />
  );
}
