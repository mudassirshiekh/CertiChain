import { Check, ChevronLeft, ChevronRight, Copy, Search, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  noun = 'results',
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  noun?: string;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <nav
      aria-label="Pagination"
      className="flex items-center justify-between gap-4 border-t px-5 py-3 text-sm text-muted-foreground"
    >
      <p className="tabular">
        {total === 0
          ? `No ${noun}`
          : `${formatNumber(from)}–${formatNumber(to)} of ${formatNumber(total)} ${noun}`}
      </p>
      <div className="flex items-center gap-1">
        <Button
          variant="outline"
          size="icon"
          aria-label="Previous page"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft />
        </Button>
        <span className="px-2 tabular" aria-live="polite">
          {page} / {pages}
        </span>
        <Button
          variant="outline"
          size="icon"
          aria-label="Next page"
          disabled={page >= pages}
          onClick={() => onPageChange(page + 1)}
        >
          <ChevronRight />
        </Button>
      </div>
    </nav>
  );
}

/** Search box that reports its value after the user pauses typing. */
export function SearchInput({
  value,
  onChange,
  placeholder = 'Search',
  className,
  label = 'Search',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  label?: string;
}) {
  const [draft, setDraft] = useState(value);
  // The last text handed to onChange, so a blur-flush and the debounce timer never both send it
  const sent = useRef(value);
  // Follow external changes (e.g. 'Clear filters') by adjusting state during render, not in an effect
  const [synced, setSynced] = useState(value);
  if (value !== synced) {
    setSynced(value);
    setDraft(value);
  }
  useEffect(() => {
    sent.current = value; // the URL now holds this text (or was changed from outside)
  }, [value]);
  useEffect(() => {
    if (draft === value || draft.trim() === sent.current) return;
    const t = setTimeout(() => {
      if (draft.trim() === sent.current) return; // already applied by the blur
      sent.current = draft.trim();
      onChange(draft.trim());
    }, 300);
    return () => clearTimeout(t);
  }, [draft, value, onChange]);

  return (
    <div className={cn('relative', className)}>
      <Search
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        type="search"
        aria-label={label}
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        // Apply a typed search the moment focus leaves the box. Otherwise the 300 ms debounce could
        // fire while a click on a row is still navigating and cancel that navigation.
        onBlur={() => {
          if (draft.trim() === sent.current) return;
          sent.current = draft.trim();
          onChange(draft.trim());
        }}
        className="pr-8 pl-8"
      />
      {draft && (
        <button
          type="button"
          aria-label="Clear search"
          className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
          onClick={() => {
            setDraft('');
            sent.current = '';
            onChange('');
          }}
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

export function CopyButton({
  value,
  label = 'Copy',
  className,
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Could not copy to the clipboard');
    }
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn('size-7', className)}
          aria-label={label}
          onClick={copy}
        >
          {copied ? <Check className="text-teal" /> : <Copy />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{copied ? 'Copied' : label}</TooltipContent>
    </Tooltip>
  );
}

/** Monospace hash with copy action. */
export function HashValue({
  value,
  short = true,
  label,
}: {
  value: string | null;
  short?: boolean;
  label?: string;
}) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="inline-flex max-w-full items-center gap-1">
      <code className="truncate font-mono text-xs text-foreground" title={value}>
        {short ? `${value.slice(0, 10)}…${value.slice(-8)}` : value}
      </code>
      <CopyButton value={value} label={label ? `Copy ${label}` : 'Copy'} />
    </span>
  );
}

export function FilterBar({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 border-b px-5 py-3 sm:flex-row sm:flex-wrap sm:items-center">
      {children}
    </div>
  );
}
