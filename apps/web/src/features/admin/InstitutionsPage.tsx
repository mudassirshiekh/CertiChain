import { INSTITUTION_STATUSES } from '@certichain/shared';
import { Building2, ExternalLink, MoreHorizontal, SearchX } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FilterBar, Pagination, SearchInput } from '@/components/controls';
import { EmptyState, ErrorState, PageHeader, Panel, TableSkeleton } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { InstitutionStatusBadge } from '@/components/status';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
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
import { errorMessage } from '@/lib/api';
import { formatDate, formatNumber, humanize } from '@/lib/format';
import type { AdminInstitution, InstitutionStatus } from '@/lib/types';
import { useUrlState } from '@/lib/useUrlState';
import { useChangeInstitutionStatus, useInstitutions } from './api';
import { ApproveDialog, IdentityDialog } from './VerificationDialogs';

type Target = 'APPROVED' | 'SUSPENDED' | 'REJECTED';

/** Mirrors the API's allowed transitions so only valid actions are offered. */
const ACTIONS: Record<InstitutionStatus, Target[]> = {
  PENDING: ['APPROVED', 'REJECTED'],
  APPROVED: ['SUSPENDED'],
  SUSPENDED: ['APPROVED'],
  REJECTED: [],
};

const COPY: Record<
  Target,
  { label: string; title: (n: string) => string; description: string; destructive: boolean }
> = {
  APPROVED: {
    label: 'Approve',
    title: (n) => `Approve ${n}?`,
    description: 'The institution will be able to issue certificates and invite colleagues.',
    destructive: false,
  },
  SUSPENDED: {
    label: 'Suspend',
    title: (n) => `Suspend ${n}?`,
    description:
      'All of its users are signed out immediately and cannot sign in. Issued certificates remain verifiable.',
    destructive: true,
  },
  REJECTED: {
    label: 'Reject',
    title: (n) => `Reject ${n}?`,
    description:
      'The registration is declined and its users cannot sign in. This cannot be reversed.',
    destructive: true,
  },
};

export function InstitutionsPage() {
  const { values, page, set, hasFilters, clear } = useUrlState(['status', 'search'] as const);
  const query = useInstitutions({
    page,
    status: (values.status || undefined) as InstitutionStatus | undefined,
    search: values.search || undefined,
  });
  const change = useChangeInstitutionStatus();
  const [pending, setPending] = useState<{ inst: AdminInstitution; to: Target } | null>(null);
  const [renaming, setRenaming] = useState<AdminInstitution | null>(null);
  // Approving a non-demo institution needs verification evidence, so it has its own dialog
  const approving = pending?.to === 'APPROVED' && !pending.inst.isDemo ? pending.inst : null;

  return (
    <>
      <PageHeader
        title="Institutions"
        description="Review new registrations and manage institution access."
      />
      <Panel bodyClassName="p-0">
        <FilterBar>
          <SearchInput
            value={values.search}
            onChange={(search) => set({ search })}
            placeholder="Search name, slug or email"
            className="sm:w-72"
          />
          <Select value={values.status || 'all'} onValueChange={(status) => set({ status })}>
            <SelectTrigger className="sm:w-48" aria-label="Status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              {INSTITUTION_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {humanize(s)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FilterBar>
        {query.isLoading ? (
          <TableSkeleton columns={4} />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : !query.data?.total ? (
          hasFilters ? (
            <EmptyState
              icon={SearchX}
              title="No institutions match these filters"
              action={
                <Button variant="outline" onClick={clear}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState icon={Building2} title="No institutions have registered yet" />
          )
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-5">Institution</TableHead>
                    <TableHead className="hidden text-right md:table-cell">Users</TableHead>
                    <TableHead className="hidden text-right md:table-cell">Certificates</TableHead>
                    <TableHead className="hidden lg:table-cell">Registered</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="w-12 pr-5">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className={query.isFetching ? 'opacity-70' : undefined}>
                  {query.data.data.map((inst) => (
                    <TableRow key={inst.id}>
                      <TableCell className="max-w-0 py-3 pl-5 sm:max-w-sm">
                        <span className="block truncate font-medium">
                          {inst.name}
                          {inst.isDemo && (
                            <Badge variant="secondary" className="ml-2 align-middle">
                              Demo
                            </Badge>
                          )}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {inst.contactEmail}
                          {inst.website && (
                            <>
                              {' · '}
                              <a
                                href={inst.website}
                                target="_blank"
                                rel="noreferrer noopener"
                                className="inline-flex items-center gap-0.5 hover:text-foreground"
                              >
                                website <ExternalLink className="size-3" />
                              </a>
                            </>
                          )}
                        </span>
                        {!inst.isDemo && inst.administrator && (
                          <span className="block truncate text-xs text-muted-foreground">
                            Admin: {inst.administrator.email} ·{' '}
                            {inst.administrator.emailVerified
                              ? 'email verified'
                              : 'email not verified'}
                          </span>
                        )}
                        {inst.statusReason && (
                          <span className="block truncate text-xs text-muted-foreground">
                            Reason: {inst.statusReason}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="hidden text-right tabular md:table-cell">
                        {formatNumber(inst._count.users)}
                      </TableCell>
                      <TableCell className="hidden text-right tabular md:table-cell">
                        {formatNumber(inst._count.certificates)}
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground lg:table-cell">
                        {formatDate(inst.createdAt)}
                      </TableCell>
                      <TableCell>
                        <InstitutionStatusBadge status={inst.status} />
                      </TableCell>
                      <TableCell className="pr-5 text-right">
                        {ACTIONS[inst.status].length > 0 && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={`Actions for ${inst.name}`}
                              >
                                <MoreHorizontal />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {ACTIONS[inst.status].map((to, i) => (
                                <div key={to}>
                                  {i > 0 && COPY[to].destructive && <DropdownMenuSeparator />}
                                  <DropdownMenuItem
                                    variant={COPY[to].destructive ? 'destructive' : 'default'}
                                    onSelect={() => setPending({ inst, to })}
                                  >
                                    {COPY[to].label}
                                  </DropdownMenuItem>
                                </div>
                              ))}
                              {!inst.isDemo &&
                                (inst.status === 'APPROVED' || inst.status === 'SUSPENDED') && (
                                  <DropdownMenuItem onSelect={() => setRenaming(inst)}>
                                    Change verified identity
                                  </DropdownMenuItem>
                                )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <Pagination
              page={page}
              pageSize={20}
              total={query.data.total}
              onPageChange={(p) => set({ page: p })}
              noun="institutions"
            />
          </>
        )}
      </Panel>
      {approving && <ApproveDialog institution={approving} onClose={() => setPending(null)} />}
      {renaming && <IdentityDialog institution={renaming} onClose={() => setRenaming(null)} />}
      {pending && !approving && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setPending(null)}
          title={COPY[pending.to].title(pending.inst.name)}
          description={COPY[pending.to].description}
          confirmLabel={COPY[pending.to].label}
          destructive={COPY[pending.to].destructive}
          pending={change.isPending}
          reason={
            pending.to === 'APPROVED'
              ? undefined
              : { label: 'Reason (shared with the institution)', minLength: 3, maxLength: 500 }
          }
          onConfirm={(reason) =>
            change.mutate(
              { id: pending.inst.id, input: { status: pending.to, ...(reason ? { reason } : {}) } },
              {
                onSuccess: () => {
                  toast.success(`${pending.inst.name}: ${humanize(pending.to)}`);
                  setPending(null);
                },
                onError: (e) => toast.error(errorMessage(e)),
              },
            )
          }
        />
      )}
    </>
  );
}
