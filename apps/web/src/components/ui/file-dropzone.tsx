import { FileText, Upload, X } from 'lucide-react';
import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { cn } from '@/lib/utils';

/**
 * Accessible file picker: click to browse or drag and drop. It wraps a real, labelled
 * <input type="file">, so the browser, assistive technology and the caller's onChange all behave
 * exactly as with a native input; dropped files are delivered through that same input.
 */
export function FileDropzone({
  id,
  label,
  accept,
  multiple = false,
  hint,
  disabled = false,
  busy = false,
  onChange,
  onClear,
  className,
}: {
  id: string;
  /** Accessible name of the file input */
  label: string;
  accept: string;
  multiple?: boolean;
  /** Accepted types and limits, shown under the prompt */
  hint?: string;
  disabled?: boolean;
  /** Shows a processing state (for example while a file is being read) */
  busy?: boolean;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  /** Called when the person removes the selection; the remove button appears only when provided */
  onClear?: () => void;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [names, setNames] = useState<string[]>([]);
  const [over, setOver] = useState(false);

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    setNames([...(e.target.files ?? [])].map((f) => f.name));
    onChange(e);
  };
  const drop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setOver(false);
    if (disabled || !ref.current || e.dataTransfer.files.length === 0) return;
    const dt = new DataTransfer();
    const files = multiple ? [...e.dataTransfer.files] : [e.dataTransfer.files[0]!];
    files.forEach((f) => dt.items.add(f));
    ref.current.files = dt.files;
    ref.current.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const clear = () => {
    if (ref.current) ref.current.value = '';
    setNames([]);
    onClear?.();
  };

  return (
    <div className={className}>
      <label
        htmlFor={id}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={cn(
          'flex cursor-pointer flex-col items-center gap-1 rounded-xl border border-dashed bg-muted/30 px-4 py-6 text-center transition-colors focus-within:ring-2 focus-within:ring-ring hover:border-primary/50 hover:bg-accent/40',
          over && 'border-primary bg-accent/60',
          disabled && 'pointer-events-none opacity-50',
        )}
      >
        <Upload className="size-5 text-muted-foreground" aria-hidden />
        <span className="text-sm font-medium">
          {busy ? 'Reading the file…' : 'Click to browse or drag and drop'}
        </span>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
        <input
          ref={ref}
          id={id}
          type="file"
          accept={accept}
          multiple={multiple}
          disabled={disabled}
          aria-label={label}
          className="sr-only"
          onChange={handleChange}
        />
      </label>
      {names.length > 0 && (
        <ul className="mt-2 grid gap-1" aria-label="Selected files">
          {names.slice(0, 5).map((n) => (
            <li
              key={n}
              className="flex items-center gap-2 rounded-lg border bg-card px-3 py-1.5 text-sm"
            >
              <FileText className="size-4 shrink-0 text-primary" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{n}</span>
              {onClear && names.length === 1 && (
                <button
                  type="button"
                  onClick={clear}
                  aria-label={`Remove ${n}`}
                  className="rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <X className="size-4" aria-hidden />
                </button>
              )}
            </li>
          ))}
          {names.length > 5 && (
            <li className="px-1 text-xs text-muted-foreground">and {names.length - 5} more</li>
          )}
          {onClear && names.length > 1 && (
            <li>
              <button
                type="button"
                onClick={clear}
                className="text-xs text-muted-foreground underline hover:text-foreground"
              >
                Remove all
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
