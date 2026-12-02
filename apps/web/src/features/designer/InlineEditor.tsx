import { fittedFontSize, sanitizeDesignText, type TextElement } from '@certichain/shared';
import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent } from 'react';

const CSS_FONT: Record<TextElement['fontFamily'], string> = {
  Helvetica: 'Helvetica, Arial, sans-serif',
  Times: '"Times New Roman", Times, serif',
  Courier: '"Courier New", Courier, monospace',
};

/**
 * Edits a text element in place. It is a plain textarea laid exactly over the element inside the
 * scaled page, with the element's own typography, so cursor, selection, copy/paste, multiline and
 * touch editing all behave natively and zoom is respected. Blur commits; Escape cancels.
 */
export function InlineEditor({
  element: e,
  value,
  maxLength,
  singleLine = false,
  fit = false,
  label,
  onChange,
  onCommit,
  onCancel,
}: {
  element: TextElement;
  value: string;
  maxLength: number;
  singleLine?: boolean;
  /** Editing a sample value: show it shrunk to fit exactly as the page does */
  fit?: boolean;
  label: string;
  onChange: (next: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);

  useEffect(() => {
    const t = ref.current;
    if (!t) return;
    t.focus({ preventScroll: true });
    t.select(); // like other design tools: typing replaces, a click places the cursor
  }, []);

  // Grow the textarea to its text so a vertically centred or bottom-aligned element does not jump
  useEffect(() => {
    const t = ref.current;
    if (!t) return;
    t.style.height = '0px';
    t.style.height = `${Math.min(t.scrollHeight, e.h)}px`;
  }, [value, e.h, e.fontSize]);

  const size = fit ? fittedFontSize(e, value) : e.fontSize;

  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    if (commit) onCommit();
    else onCancel();
  };

  function key(ev: KeyboardEvent<HTMLTextAreaElement>) {
    // Nothing typed here may reach the canvas or the editor's shortcuts
    ev.stopPropagation();
    if (ev.key === 'Escape') {
      ev.preventDefault();
      finish(false);
    } else if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey || (singleLine && !ev.shiftKey))) {
      ev.preventDefault();
      finish(true);
    }
  }

  function paste(ev: ClipboardEvent<HTMLTextAreaElement>) {
    ev.preventDefault();
    const text = ev.clipboardData.getData('text/plain');
    const t = ev.currentTarget;
    const next = t.value.slice(0, t.selectionStart) + text + t.value.slice(t.selectionEnd);
    onChange(sanitizeDesignText(singleLine ? next.replace(/\s*\n\s*/g, ' ') : next, maxLength));
  }

  return (
    <div
      style={{
        position: 'absolute',
        left: e.x,
        top: e.y,
        width: e.w,
        height: e.h,
        display: 'flex',
        flexDirection: 'column',
        justifyContent:
          e.valign === 'middle' ? 'center' : e.valign === 'bottom' ? 'flex-end' : 'flex-start',
        zIndex: 5,
        pointerEvents: 'none',
      }}
    >
      <textarea
        ref={ref}
        aria-label={label}
        data-testid="inline-editor"
        value={value}
        maxLength={maxLength}
        spellCheck={false}
        rows={1}
        style={{
          pointerEvents: 'auto',
          width: '100%',
          boxSizing: 'border-box',
          margin: 0,
          padding: 0,
          border: 'none',
          outline: '1.5px dashed #0d9488',
          outlineOffset: 0,
          resize: 'none',
          overflow: 'hidden',
          background: 'rgba(255,255,255,0.35)',
          fontFamily: CSS_FONT[e.fontFamily],
          fontSize: size,
          fontWeight: e.bold ? 700 : 400,
          fontStyle: e.italic ? 'italic' : 'normal',
          color: e.color,
          textAlign: e.align,
          letterSpacing: e.letterSpacing,
          lineHeight: `${size * e.lineHeight}px`,
          whiteSpace: 'pre-wrap',
          overflowWrap: 'break-word',
          caretColor: e.color,
          touchAction: 'manipulation',
        }}
        onPointerDown={(ev) => ev.stopPropagation()}
        onChange={(ev) =>
          onChange(
            sanitizeDesignText(
              singleLine ? ev.target.value.replace(/\n/g, ' ') : ev.target.value,
              maxLength,
            ),
          )
        }
        onKeyDown={key}
        onPaste={paste}
        onBlur={() => finish(true)}
      />
    </div>
  );
}
