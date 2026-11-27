import { AUDIT_ACTIONS } from '@certichain/shared';
import { ScrollText, SearchX } from 'lucide-react';
import { FilterBar, Pagination } from '@/components/controls';
import { EmptyState, ErrorState, PageHeader, Panel, TableSkeleton } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuth } from '@/features/auth/auth';
import { formatDateTime } from '@/lib/format';
import { useUrlState } from '@/lib/useUrlState';
import { useAuditLogs } from '../admin/api';
import { actionLabel, describeAudit } from './describe';

export function ActivityPage() {
  const { isPlatformAdmin } = useAuth();
  const { values, page, set, hasFilters, clear } = useUrlState([
    'action',
    'from',
    'to',
    'institutionId',
  ] as const);
  const query = useAuditLogs({
    page,
    action: values.action || undefined,
    // Date inputs are calendar days: include the whole "to" day
    from: values.from ? `${values.from}T00:00:00.000Z` : undefined,
    to: values.to ? `${values.to}T23:59:59.999Z` : undefined,
    institutionId: values.institutionId || undefined,
  });

  return (
    <>
      <PageHeader
        title="Activity log"
        description={
          isPlatformAdmin
            ? 'Security-relevant events across all institutions. Entries cannot be edited or deleted.'
            : 'Security-relevant events in your institution. Entries cannot be edited or deleted.'
        }
      />
      <Panel bodyClassName="p-0">
        <FilterBar>
          <Select value={values.action || 'all'} onValueChange={(action) => set({ action })}>
            <SelectTrigger className="sm:w-64" aria-label="Event type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All events</SelectItem>
              {AUDIT_ACTIONS.map((a) => (
                <SelectItem key={a} value={a}>
                  {actionLabel(a)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex items-center gap-2">
            <Label htmlFor="activity-from" className="text-xs text-muted-foreground">
              From
            </Label>
            <Input
              id="activity-from"
              type="date"
              value={values.from}
              max={values.to || undefined}
              onChange={(e) => set({ from: e.target.value })}
              className="w-40"
            />
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="activity-to" className="text-xs text-muted-foreground">
              To
            </Label>
            <Input
              id="activity-to"
              type="date"
              value={values.to}
              min={values.from || undefined}
              onChange={(e) => set({ to: e.target.value })}
              className="w-40"
            />
          </div>
          {hasFilters && (
            <Button variant="ghost" size="sm" onClick={clear} className="sm:ml-auto">
              Clear filters
            </Button>
          )}
        </FilterBar>
        {query.isLoading ? (
          <TableSkeleton columns={4} />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : !query.data?.total ? (
          <EmptyState
            icon={hasFilters ? SearchX : ScrollText}
            title={hasFilters ? 'No events match these filters' : 'No activity yet'}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-5">Event</TableHead>
                    <TableHead className="hidden sm:table-cell">By</TableHead>
                    <TableHead className="hidden lg:table-cell">IP address</TableHead>
                    <TableHead className="pr-5 text-right">When</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className={query.isFetching ? 'opacity-70' : undefined}>
                  {query.data.data.map((log) => {
                    const detail = describeAudit(log);
                    return (
                      <TableRow key={log.id}>
                        <TableCell className="max-w-0 py-3 pl-5 sm:max-w-md">
                          <span className="block truncate font-medium">
                            {actionLabel(log.action)}
                          </span>
                          {detail && (
                            <span className="block truncate text-xs text-muted-foreground">
                              {detail}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="hidden sm:table-cell">
                          {log.actor ? (
                            <>
                              <span className="block">{log.actor.name}</span>
                              <span className="block text-xs text-muted-foreground">
                                {log.actor.email}
                              </span>
                            </>
                          ) : (
                            <span className="text-muted-foreground">System</span>
                          )}
                        </TableCell>
                        <TableCell className="hidden font-mono text-xs text-muted-foreground lg:table-cell">
                          {log.ipAddress ?? '—'}
                        </TableCell>
                        <TableCell className="pr-5 text-right text-muted-foreground tabular">
                          {formatDateTime(log.createdAt)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            <Pagination
              page={page}
              pageSize={25}
              total={query.data.total}
              onPageChange={(p) => set({ page: p })}
              noun="events"
            />
          </>
        )}
      </Panel>
    </>
  );
}
