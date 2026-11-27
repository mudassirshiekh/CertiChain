import { Check, Users, X } from 'lucide-react';
import { useState } from 'react';
import { SearchInput } from '@/components/controls';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage } from '@/lib/api';
import type { Recipient } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useRecipients } from '../recipients/api';

/** Searchable single-select of the institution's existing recipients. */
export function RecipientPicker({
  value,
  onChange,
  invalid,
}: {
  value: Recipient | null;
  onChange: (recipient: Recipient | null) => void;
  invalid?: boolean;
}) {
  const [search, setSearch] = useState('');
  const query = useRecipients({ page: 1, pageSize: 6, search: search || undefined }, !value);

  if (value) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-2.5">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{value.fullName}</p>
          <p className="truncate text-xs text-muted-foreground">
            {value.email}
            {value.externalRef ? ` · ${value.externalRef}` : ''}
          </p>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
          <X /> Change
        </Button>
      </div>
    );
  }

  return (
    <div className={cn('rounded-lg border', invalid && 'border-destructive')}>
      <div className="border-b p-2">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search recipients by name or email"
          label="Search recipients"
        />
      </div>
      <div role="listbox" aria-label="Recipients" className="max-h-64 overflow-y-auto p-1">
        {query.isLoading ? (
          <div className="grid gap-2 p-2">
            <Skeleton className="h-9" />
            <Skeleton className="h-9" />
          </div>
        ) : query.isError ? (
          <p className="p-3 text-sm text-destructive">{errorMessage(query.error)}</p>
        ) : query.data?.data.length ? (
          query.data.data.map((r) => (
            <button
              key={r.id}
              type="button"
              role="option"
              aria-selected={false}
              onClick={() => onChange(r)}
              className="flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-2 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
            >
              <span className="min-w-0">
                <span className="block truncate text-sm">{r.fullName}</span>
                <span className="block truncate text-xs text-muted-foreground">{r.email}</span>
              </span>
              <Check className="size-4 text-transparent" aria-hidden />
            </button>
          ))
        ) : (
          <div className="flex flex-col items-center gap-1 px-3 py-6 text-center">
            <Users className="size-4 text-muted-foreground" aria-hidden />
            <p className="text-sm text-muted-foreground">
              {search
                ? 'No recipients match your search.'
                : 'No recipients yet. Add a new one instead.'}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
