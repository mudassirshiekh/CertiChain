import type { CertificateDesign } from '@certichain/shared';

/** Undo/redo over whole designs (they are small). Consecutive edits can be merged with `merge`. */
export interface History {
  past: CertificateDesign[];
  present: CertificateDesign;
  future: CertificateDesign[];
  /** Key of the last merged edit, so typing in one field is one undo step */
  mergeKey: string | null;
}

export const MAX_HISTORY = 100;

export const initHistory = (present: CertificateDesign): History => ({
  past: [],
  present,
  future: [],
  mergeKey: null,
});

export function push(h: History, next: CertificateDesign, mergeKey: string | null = null): History {
  if (next === h.present) return h;
  if (mergeKey && h.mergeKey === mergeKey) return { ...h, present: next, future: [] };
  return {
    past: [...h.past, h.present].slice(-MAX_HISTORY),
    present: next,
    future: [],
    mergeKey,
  };
}

export function undo(h: History): History {
  const prev = h.past.at(-1);
  if (!prev) return h;
  return {
    past: h.past.slice(0, -1),
    present: prev,
    future: [h.present, ...h.future],
    mergeKey: null,
  };
}

export function redo(h: History): History {
  const next = h.future[0];
  if (!next) return h;
  return {
    past: [...h.past, h.present],
    present: next,
    future: h.future.slice(1),
    mergeKey: null,
  };
}
