import type { ComponentProps, MouseEvent } from 'react';
import { useNavigate } from 'react-router';
import { TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';

/**
 * A table row that opens `to` when clicked anywhere (mouse or touch). The row's own link stays the
 * accessible, keyboard-focusable way in, so this adds no extra tab stop. Clicks on buttons, links and
 * other controls inside the row keep their own behaviour; Ctrl/Cmd/Shift/middle-click open a new tab
 * like a normal link, and selecting text does not navigate.
 */
export function ClickableRow({
  to,
  className,
  onClick,
  ...props
}: { to: string } & Omit<ComponentProps<typeof TableRow>, 'onClick'> & {
    onClick?: (e: MouseEvent<HTMLTableRowElement>) => void;
  }) {
  const navigate = useNavigate();
  return (
    <TableRow
      {...props}
      data-href={to}
      className={cn(
        'cursor-pointer focus-within:bg-muted/60 hover:bg-muted/60 [&:has(a:focus-visible)]:bg-muted/60',
        className,
      )}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented) return;
        const target = e.target as HTMLElement;
        if (
          target.closest('a,button,input,select,textarea,[role="menuitem"],[data-no-row-click]')
        ) {
          return;
        }
        if (window.getSelection()?.toString()) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey) {
          window.open(to, '_blank', 'noopener');
          return;
        }
        // Commit any half-typed search first so its delayed update cannot cancel this navigation
        (document.activeElement as HTMLElement | null)?.blur?.();
        void navigate(to);
      }}
    />
  );
}
