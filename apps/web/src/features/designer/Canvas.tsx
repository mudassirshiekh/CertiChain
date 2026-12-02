import { PAGE_SIZE, type CertificateDesign, type DesignElement } from '@certichain/shared';
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { ElementBody, type DesignContext } from './DesignView';
import { InlineEditor } from './InlineEditor';
import {
  clampToPage,
  elementStyle,
  labelOf,
  minSize,
  resizeRect,
  snapMove,
  type Guide,
  type Handle,
  type Rect,
} from './geometry';

const HANDLES: { h: Handle; x: number; y: number; cursor: string }[] = [
  { h: 'nw', x: 0, y: 0, cursor: 'nwse-resize' },
  { h: 'n', x: 0.5, y: 0, cursor: 'ns-resize' },
  { h: 'ne', x: 1, y: 0, cursor: 'nesw-resize' },
  { h: 'e', x: 1, y: 0.5, cursor: 'ew-resize' },
  { h: 'se', x: 1, y: 1, cursor: 'nwse-resize' },
  { h: 's', x: 0.5, y: 1, cursor: 'ns-resize' },
  { h: 'sw', x: 0, y: 1, cursor: 'nesw-resize' },
  { h: 'w', x: 0, y: 0.5, cursor: 'ew-resize' },
];

interface DragState {
  kind: 'move' | 'resize';
  id: string;
  handle?: Handle;
  start: Rect;
  px: number;
  py: number;
  base: CertificateDesign;
}

export interface CanvasProps {
  design: CertificateDesign;
  ctx: DesignContext;
  zoom: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Called once when an edit is finished (drag end, keyboard nudge) */
  onCommit: (design: CertificateDesign, mergeKey?: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  /** Inline text editing: while set, dragging, resizing and element shortcuts are off */
  editing: InlineEdit | null;
  onStartEdit: (id: string) => void;
  onEditChange: (value: string) => void;
  onEditCommit: () => void;
  onEditCancel: () => void;
}

export interface InlineEdit {
  id: string;
  value: string;
  maxLength: number;
  singleLine: boolean;
  fit?: boolean;
  label: string;
}

/** Interactive page: select, drag, resize (mouse, touch, pen and keyboard) with snapping guides. */
export function Canvas({
  design,
  ctx,
  zoom,
  selectedId,
  onSelect,
  onCommit,
  onDuplicate,
  onDelete,
  editing,
  onStartEdit,
  onEditChange,
  onEditCommit,
  onEditCancel,
}: CanvasProps) {
  const page = PAGE_SIZE[design.orientation];
  const drag = useRef<DragState | null>(null);
  const [draft, setDraftState] = useState<CertificateDesign | null>(null);
  // pointermove updates are batched, so pointerup reads the latest draft from a ref
  const draftRef = useRef<CertificateDesign | null>(null);
  const setDraft = (d: CertificateDesign | null) => {
    draftRef.current = d;
    setDraftState(d);
  };
  const [guides, setGuides] = useState<Guide[]>([]);
  const shown = draft ?? design;

  const patch = (base: CertificateDesign, id: string, r: Rect): CertificateDesign => ({
    ...base,
    elements: base.elements.map((e) => (e.id === id ? { ...e, ...r } : e)),
  });

  function begin(ev: PointerEvent, e: DesignElement, kind: 'move' | 'resize', handle?: Handle) {
    ev.stopPropagation();
    if (editing) return; // a click elsewhere only ends the edit (the editor commits on blur)
    onSelect(e.id);
    if (e.locked) return;
    (ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId);
    drag.current = {
      kind,
      id: e.id,
      handle,
      start: { x: e.x, y: e.y, w: e.w, h: e.h },
      px: ev.clientX,
      py: ev.clientY,
      base: design,
    };
  }

  function move(ev: PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const dx = (ev.clientX - d.px) / zoom;
    const dy = (ev.clientY - d.py) / zoom;
    const el = d.base.elements.find((x) => x.id === d.id)!;
    if (d.kind === 'move') {
      const others = d.base.elements
        .filter((x) => x.id !== d.id)
        .map(({ x, y, w, h }) => ({ x, y, w, h }));
      const moved = clampToPage(
        { ...d.start, x: d.start.x + dx, y: d.start.y + dy },
        d.base.orientation,
      );
      const snapped = ev.altKey
        ? { rect: moved, guides: [] as Guide[] }
        : snapMove(moved, others, d.base.orientation, 5 / Math.max(zoom, 0.5));
      setGuides(snapped.guides);
      setDraft(patch(d.base, d.id, clampToPage(snapped.rect, d.base.orientation)));
    } else {
      setDraft(
        patch(
          d.base,
          d.id,
          resizeRect(d.start, d.handle!, dx, dy, minSize(el), el.type === 'qr', d.base.orientation),
        ),
      );
    }
  }

  function end() {
    const d = drag.current;
    drag.current = null;
    setGuides([]);
    const last = draftRef.current;
    if (d && last) onCommit(last);
    setDraft(null);
  }

  function key(ev: KeyboardEvent, e: DesignElement) {
    if (editing) return;
    if (ev.key === 'Enter' && e.type === 'text' && !e.locked) {
      ev.preventDefault();
      onStartEdit(e.id);
      return;
    }
    const mod = ev.ctrlKey || ev.metaKey;
    if (mod && ev.key.toLowerCase() === 'd') {
      ev.preventDefault();
      onDuplicate(e.id);
    } else if (ev.key === 'Delete' || ev.key === 'Backspace') {
      ev.preventDefault();
      onDelete(e.id);
    } else if (ev.key === 'Escape') {
      onSelect(null);
    } else if (ev.key.startsWith('Arrow') && !e.locked && !mod) {
      ev.preventDefault();
      const step = ev.shiftKey ? 10 : 1;
      const dx = ev.key === 'ArrowLeft' ? -step : ev.key === 'ArrowRight' ? step : 0;
      const dy = ev.key === 'ArrowUp' ? -step : ev.key === 'ArrowDown' ? step : 0;
      const r = clampToPage({ x: e.x + dx, y: e.y + dy, w: e.w, h: e.h }, design.orientation);
      onCommit(patch(design, e.id, r), `nudge-${e.id}`);
    }
  }

  const selected = shown.elements.find((e) => e.id === selectedId) ?? null;
  const editingEl = editing ? shown.elements.find((e) => e.id === editing.id) : null;
  const hs = 9 / zoom;

  return (
    <div
      role="application"
      aria-label="Certificate canvas. Select an element, then use the arrow keys to move it."
      style={{ width: page.w * zoom, height: page.h * zoom, position: 'relative', flex: 'none' }}
      onPointerDown={() => onSelect(null)}
    >
      <div
        data-testid="design-page"
        style={{
          width: page.w,
          height: page.h,
          transform: `scale(${zoom})`,
          transformOrigin: 'top left',
          position: 'absolute',
          left: 0,
          top: 0,
          background: shown.background,
          overflow: 'hidden',
          boxShadow: '0 0 0 1px #d1d5db',
        }}
      >
        {shown.elements.map((e) => (
          <div
            key={e.id}
            role="button"
            tabIndex={0}
            aria-label={`${labelOf(e)}${e.locked ? ' (locked)' : ''}`}
            aria-pressed={e.id === selectedId}
            data-element={e.id}
            style={{
              ...elementStyle(e),
              cursor: e.locked ? 'default' : 'move',
              touchAction: 'none',
              outline: e.id === selectedId ? `${1.5 / zoom}px solid #0d9488` : 'none',
              outlineOffset: 0,
            }}
            onPointerDown={(ev) => begin(ev, e, 'move')}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            onFocus={() => !editing && onSelect(e.id)}
            onKeyDown={(ev) => key(ev, e)}
            onDoubleClick={() => e.type === 'text' && !e.locked && !editing && onStartEdit(e.id)}
          >
            <div
              style={{
                width: '100%',
                height: '100%',
                pointerEvents: 'none',
                visibility: editing?.id === e.id ? 'hidden' : 'visible',
              }}
            >
              <ElementBody e={e} ctx={ctx} />
            </div>
          </div>
        ))}
        {guides.map((g) => (
          <div
            key={`${g.axis}-${g.pos}`}
            aria-hidden
            data-guide={g.axis}
            style={{
              position: 'absolute',
              background: '#ef4444',
              pointerEvents: 'none',
              ...(g.axis === 'x'
                ? { left: g.pos, top: 0, width: 1 / zoom, height: page.h }
                : { top: g.pos, left: 0, height: 1 / zoom, width: page.w }),
            }}
          />
        ))}
        {editingEl?.type === 'text' && editing && (
          <InlineEditor
            element={editingEl}
            value={editing.value}
            maxLength={editing.maxLength}
            singleLine={editing.singleLine}
            fit={editing.fit}
            label={editing.label}
            onChange={onEditChange}
            onCommit={onEditCommit}
            onCancel={onEditCancel}
          />
        )}
        {selected?.type === 'text' && !selected.locked && !editing && (
          <button
            type="button"
            data-testid="edit-text-pill"
            onPointerDown={(ev) => ev.stopPropagation()}
            onClick={() => onStartEdit(selected.id)}
            style={{
              position: 'absolute',
              left: selected.x,
              top: Math.max(selected.y - 30 / zoom, 0),
              transform: `scale(${1 / zoom})`,
              transformOrigin: 'top left',
              height: 28,
              padding: '0 12px',
              borderRadius: 14,
              background: '#0f1b3d',
              color: '#fff',
              fontSize: 12,
              fontFamily: 'system-ui, sans-serif',
              whiteSpace: 'nowrap',
              cursor: 'pointer',
              zIndex: 6,
            }}
          >
            Edit text
          </button>
        )}
        {selected &&
          !selected.locked &&
          !editing &&
          HANDLES.map((h) => (
            <div
              key={h.h}
              role="presentation"
              data-handle={h.h}
              style={{
                position: 'absolute',
                left: selected.x + selected.w * h.x - hs / 2,
                top: selected.y + selected.h * h.y - hs / 2,
                width: hs,
                height: hs,
                background: '#fff',
                border: `${1.5 / zoom}px solid #0d9488`,
                cursor: h.cursor,
                touchAction: 'none',
              }}
              onPointerDown={(ev) => begin(ev, selected, 'resize', h.h)}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={end}
            />
          ))}
      </div>
    </div>
  );
}
