import { Search, ArrowRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { navFor, STUDENT_NAV, type NavItem } from '@/layouts/navigation';
import type { Role } from '@/lib/types';
import { cn } from '@/lib/utils';

const CODE = /^CC-[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/i;
const BADGE = /^BG-[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/i;

interface Entry {
  key: string;
  label: string;
  hint?: string;
  to: string;
  icon?: NavItem['icon'];
}

/**
 * Ctrl/Cmd+K quick navigation. It only offers pages the signed-in role can already open, plus three
 * lookups that map to existing pages: a certificate ID (public verification), a badge ID (public
 * badge page) and a free-text search of the certificate list (staff only).
 */
function PaletteBody({ role, onOpenChange }: { role: Role; onOpenChange: (o: boolean) => void }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const entries = useMemo<Entry[]>(() => {
    const q = query.trim();
    const pages: Entry[] = (
      role === 'STUDENT' ? STUDENT_NAV : navFor(role).flatMap((g) => g.items)
    ).map((i) => ({
      key: i.to,
      label: i.label,
      to: i.to,
      icon: i.icon,
      hint: `${i.label} ${i.keywords ?? ''}`.toLowerCase(),
    }));
    const lookups: Entry[] = [];
    if (CODE.test(q))
      lookups.push({
        key: 'code',
        label: `Verify certificate ${q.toUpperCase()}`,
        to: `/verify/${q.toUpperCase()}`,
      });
    if (BADGE.test(q))
      lookups.push({
        key: 'badge',
        label: `Open badge ${q.toUpperCase()}`,
        to: `/badges/${q.toUpperCase()}`,
      });
    if (
      q.length >= 2 &&
      role !== 'STUDENT' &&
      role !== 'PLATFORM_ADMIN' &&
      !CODE.test(q) &&
      !BADGE.test(q)
    ) {
      lookups.push({
        key: 'search',
        label: `Search certificates for “${q}”`,
        to: `/certificates?search=${encodeURIComponent(q)}`,
      });
    }
    const match = q ? pages.filter((p) => p.hint!.includes(q.toLowerCase())) : pages;
    // Exact ID lookups first, then pages, and the free-text search last so Enter never hijacks a page name
    const idLookups = lookups.filter((l) => l.key !== 'search');
    const search = lookups.filter((l) => l.key === 'search');
    return [...idLookups, ...match, ...search];
  }, [query, role]);

  const go = (e: Entry) => {
    onOpenChange(false);
    void navigate(e.to);
  };

  return (
    <>
      <DialogTitle className="sr-only">Quick navigation</DialogTitle>
      <DialogDescription className="sr-only">
        Type to find a page, or paste a certificate or badge ID.
      </DialogDescription>
      <div className="flex items-center gap-2 border-b px-3">
        <Search className="size-4 text-muted-foreground" aria-hidden />
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls="palette-list"
          aria-label="Search pages"
          placeholder="Go to a page or paste a certificate ID…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, entries.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Enter' && entries[active]) {
              e.preventDefault();
              go(entries[active]!);
            }
          }}
          className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </div>
      <ul
        id="palette-list"
        role="listbox"
        aria-label="Results"
        className="max-h-80 overflow-y-auto p-1.5"
      >
        {entries.length === 0 && (
          <li className="px-3 py-6 text-center text-sm text-muted-foreground">
            Nothing matches “{query}”.
          </li>
        )}
        {entries.map((e, i) => {
          const Icon = e.icon ?? ArrowRight;
          return (
            <li key={e.key} role="option" aria-selected={i === active}>
              <button
                type="button"
                onMouseEnter={() => setActive(i)}
                onClick={() => go(e)}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm',
                  i === active ? 'bg-sidebar-accent text-foreground' : 'text-muted-foreground',
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{e.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/**
 * Ctrl/Cmd+K quick navigation. The body mounts fresh on every open, so its state always starts clean.
 */
export function CommandPalette({
  role,
  open,
  onOpenChange,
}: {
  role: Role;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="top-[20%] translate-y-0 gap-0 p-0 sm:max-w-lg"
        showCloseButton={false}
      >
        <PaletteBody role={role} onOpenChange={onOpenChange} />
      </DialogContent>
    </Dialog>
  );
}
