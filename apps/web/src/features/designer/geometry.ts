import {
  DESIGN_LIMITS,
  PAGE_SIZE,
  type CertificateDesign,
  type DesignElement,
  type Orientation,
} from '@certichain/shared';

import type { CSSProperties } from 'react';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export interface Guide {
  axis: 'x' | 'y';
  pos: number;
}

export const SNAP_DISTANCE = 5;

export const minSize = (e: Pick<DesignElement, 'type'>) =>
  e.type === 'qr' ? DESIGN_LIMITS.minQrSize : e.type === 'shape' ? 1 : 8;

const round = (n: number) => Math.round(n * 10) / 10;

export function clampToPage(r: Rect, orientation: Orientation): Rect {
  const p = PAGE_SIZE[orientation];
  const w = Math.min(r.w, p.w);
  const h = Math.min(r.h, p.h);
  return {
    w: round(w),
    h: round(h),
    x: round(Math.min(Math.max(r.x, 0), p.w - w)),
    y: round(Math.min(Math.max(r.y, 0), p.h - h)),
  };
}

/** Lines an element can snap to: page edges and centre, and every other element's edges and centre. */
function targets(others: Rect[], orientation: Orientation) {
  const p = PAGE_SIZE[orientation];
  const xs = [0, p.w / 2, p.w];
  const ys = [0, p.h / 2, p.h];
  for (const o of others) {
    xs.push(o.x, o.x + o.w / 2, o.x + o.w);
    ys.push(o.y, o.y + o.h / 2, o.y + o.h);
  }
  return { xs, ys };
}

/** Moves `r` onto the nearest guide within `threshold` points, on each axis independently. */
export function snapMove(
  r: Rect,
  others: Rect[],
  orientation: Orientation,
  threshold = SNAP_DISTANCE,
): { rect: Rect; guides: Guide[] } {
  const { xs, ys } = targets(others, orientation);
  const guides: Guide[] = [];
  const best = (edges: number[], lines: number[]) => {
    let pick: { delta: number; line: number } | null = null;
    for (const e of edges) {
      for (const l of lines) {
        const d = l - e;
        if (Math.abs(d) <= threshold && (!pick || Math.abs(d) < Math.abs(pick.delta))) {
          pick = { delta: d, line: l };
        }
      }
    }
    return pick;
  };
  const sx = best([r.x, r.x + r.w / 2, r.x + r.w], xs);
  const sy = best([r.y, r.y + r.h / 2, r.y + r.h], ys);
  if (sx) guides.push({ axis: 'x', pos: sx.line });
  if (sy) guides.push({ axis: 'y', pos: sy.line });
  return {
    rect: { ...r, x: round(r.x + (sx?.delta ?? 0)), y: round(r.y + (sy?.delta ?? 0)) },
    guides,
  };
}

/** New rectangle when dragging `handle` by (dx, dy) points. Squares stay square. */
export function resizeRect(
  start: Rect,
  handle: Handle,
  dx: number,
  dy: number,
  min: number,
  square: boolean,
  orientation: Orientation,
): Rect {
  let { x, y, w, h } = start;
  if (handle.includes('e')) w = start.w + dx;
  if (handle.includes('s')) h = start.h + dy;
  if (handle.includes('w')) {
    w = start.w - dx;
    x = start.x + dx;
  }
  if (handle.includes('n')) {
    h = start.h - dy;
    y = start.y + dy;
  }
  if (square) {
    // an edge handle follows the dragged side; a corner follows the larger change
    const size =
      handle === 'e' || handle === 'w' ? w : handle === 'n' || handle === 's' ? h : Math.max(w, h);
    if (handle.includes('w')) x = start.x + start.w - size;
    if (handle.includes('n')) y = start.y + start.h - size;
    w = size;
    h = size;
  }
  if (w < min) {
    if (handle.includes('w')) x = start.x + start.w - min;
    w = min;
  }
  if (h < min) {
    if (handle.includes('n')) y = start.y + start.h - min;
    h = min;
  }
  return clampToPage({ x, y, w, h }, orientation);
}

/** Switching orientation keeps every element on the page by scaling positions and sizes. */
export function changeOrientation(
  design: CertificateDesign,
  orientation: Orientation,
): CertificateDesign {
  if (design.orientation === orientation) return design;
  const from = PAGE_SIZE[design.orientation];
  const to = PAGE_SIZE[orientation];
  const sx = to.w / from.w;
  const sy = to.h / from.h;
  return {
    ...design,
    orientation,
    elements: design.elements.map((e) => {
      const size = e.type === 'qr' ? Math.max(Math.min(e.w * Math.min(sx, sy), to.w), 64) : null;
      const r = clampToPage(
        {
          x: e.x * sx,
          y: e.y * sy,
          w: size ?? e.w * sx,
          h: size ?? e.h * sy,
        },
        orientation,
      );
      return { ...e, ...r };
    }),
  };
}

export type AlignTo = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export function alignToPage(r: Rect, to: AlignTo, orientation: Orientation): Rect {
  const p = PAGE_SIZE[orientation];
  switch (to) {
    case 'left':
      return { ...r, x: 0 };
    case 'center':
      return { ...r, x: round((p.w - r.w) / 2) };
    case 'right':
      return { ...r, x: round(p.w - r.w) };
    case 'top':
      return { ...r, y: 0 };
    case 'middle':
      return { ...r, y: round((p.h - r.h) / 2) };
    case 'bottom':
      return { ...r, y: round(p.h - r.h) };
  }
}

export const labelOf = (e: DesignElement) =>
  e.name?.trim() ||
  (e.type === 'text'
    ? `Text: ${e.text.slice(0, 24)}`
    : e.type === 'shape'
      ? e.shape[0]!.toUpperCase() + e.shape.slice(1)
      : e.type === 'image'
        ? e.source.kind === 'institutionLogo'
          ? 'Institution logo'
          : 'Image'
        : 'Verification QR code');

export function elementStyle(e: DesignElement): CSSProperties {
  return {
    position: 'absolute',
    left: e.x,
    top: e.y,
    width: e.w,
    height: e.h,
    boxSizing: 'border-box',
  };
}
