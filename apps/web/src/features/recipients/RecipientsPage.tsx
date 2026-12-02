import { createRecipientSchema } from '@certichain/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { KeyRound, MoreHorizontal, Pencil, Plus, SearchX, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FilterBar, Pagination, SearchInput } from '@/components/controls';
import { Field, FormError } from '@/components/form';
import { applyApiErrors } from '@/lib/formErrors';
import { EmptyState, ErrorState, PageHeader, Panel, TableSkeleton } from '@/components/page';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuth } from '@/features/auth/auth';
import { errorMessage, isApiError } from '@/lib/api';
import { formatNumber } from '@/lib/format';
import type { Recipient } from '@/lib/types';
import { useUrlState } from '@/lib/useUrlState';
import { ClaimInvitationDialog } from '@/features/student/ClaimInvitationDialog';
import { useDeleteRecipient, useRecipients, useSaveRecipient } from './api';

const PAGE_SIZE = 20;
type Input = z.input<typeof createRecipientSchema>;
type Output = z.output<typeof createRecipientSchema>;

function RecipientDialog({
  recipient,
  open,
  onOpenChange,
}: {
  recipient: Recipient | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const save = useSaveRecipient();
  const defaults: Input = {
    fullName: recipient?.fullName ?? '',
    email: recipient?.email ?? '',
    externalRef: recipient?.externalRef ?? '',
  };
  const form = useForm<Input, unknown, Output>({
    resolver: zodResolver(createRecipientSchema),
    values: defaults,
  });
  const { errors } = form.formState;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          form.reset(defaults);
          save.reset();
        }
        onOpenChange(o);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{recipient ? 'Edit recipient' : 'Add recipient'}</DialogTitle>
          <DialogDescription>
            {recipient
              ? 'Changes apply to future certificates. Issued certificates keep the name they were issued with.'
              : 'Recipients are private to your institution.'}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="grid gap-4"
          onSubmit={form.handleSubmit((input) =>
            save.mutate(
              { id: recipient?.id, input },
              {
                onSuccess: () => {
                  toast.success(recipient ? 'Recipient updated' : 'Recipient added');
                  onOpenChange(false);
                },
                onError: (err) => {
                  if (isApiError(err) && err.code === 'RECIPIENT_EMAIL_IN_USE') {
                    form.setError('email', { message: err.message });
                  } else applyApiErrors(err, form.setError);
                },
              },
            ),
          )}
        >
          <Field label="Full name" error={errors.fullName?.message}>
            <Input autoComplete="off" {...form.register('fullName')} />
          </Field>
          <Field label="Email" error={errors.email?.message}>
            <Input type="email" autoComplete="off" {...form.register('email')} />
          </Field>
          <Field
            label="Reference"
            optional
            hint="e.g. student or employee number"
            error={errors.externalRef?.message}
          >
            <Input {...form.register('externalRef')} />
          </Field>
          <FormError
            message={
              save.isError &&
              !(
                isApiError(save.error) &&
                (save.error.fieldIssues.length || save.error.code === 'RECIPIENT_EMAIL_IN_USE')
              )
                ? errorMessage(save.error)
                : null
            }
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? 'Saving…' : recipient ? 'Save changes' : 'Add recipient'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RecipientsPage() {
  const { isAdmin } = useAuth();
  const { values, page, set, hasFilters, clear } = useUrlState(['search'] as const);
  const query = useRecipients({ page, pageSize: PAGE_SIZE, search: values.search || undefined });
  const remove = useDeleteRecipient();
  const [editing, setEditing] = useState<Recipient | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState<Recipient | null>(null);
  const [claiming, setClaiming] = useState<Recipient | null>(null);

  const openNew = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  return (
    <>
      <PageHeader
        title="Recipients"
        description="People your institution issues certificates to. Recipient details are never written to the blockchain."
        actions={
          <Button onClick={openNew}>
            <Plus /> Add recipient
          </Button>
        }
      />
      <Panel bodyClassName="p-0">
        <FilterBar>
          <SearchInput
            value={values.search}
            onChange={(search) => set({ search })}
            placeholder="Search name, email or reference"
            className="sm:w-80"
          />
        </FilterBar>
        {query.isLoading ? (
          <TableSkeleton columns={3} />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : !query.data?.total ? (
          hasFilters ? (
            <EmptyState
              icon={SearchX}
              title="No recipients match your search"
              action={
                <Button variant="outline" onClick={clear}>
                  Clear search
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={Users}
              title="No recipients yet"
              description="Add recipients here, or create them automatically while issuing certificates or uploading a CSV."
              action={
                <Button onClick={openNew}>
                  <Plus /> Add recipient
                </Button>
              }
            />
          )
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-5">Name</TableHead>
                    <TableHead className="hidden md:table-cell">Reference</TableHead>
                    <TableHead className="text-right">Certificates</TableHead>
                    <TableHead className="w-12 pr-5">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className={query.isFetching ? 'opacity-70' : undefined}>
                  {query.data.data.map((r) => {
                    const count = r._count?.certificates ?? 0;
                    return (
                      <TableRow key={r.id}>
                        <TableCell className="max-w-0 py-3 pl-5 sm:max-w-sm">
                          <span className="block truncate font-medium">{r.fullName}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {r.email}
                          </span>
                        </TableCell>
                        <TableCell className="hidden text-muted-foreground md:table-cell">
                          {r.externalRef ?? '—'}
                        </TableCell>
                        <TableCell className="text-right tabular">
                          {count > 0 ? (
                            <Link
                              to={`/certificates?recipientId=${r.id}`}
                              className="underline-offset-4 hover:underline"
                            >
                              {formatNumber(count)}
                            </Link>
                          ) : (
                            <span className="text-muted-foreground">0</span>
                          )}
                        </TableCell>
                        <TableCell className="pr-5 text-right">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={`Actions for ${r.fullName}`}
                              >
                                <MoreHorizontal />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                onSelect={() => {
                                  setEditing(r);
                                  setDialogOpen(true);
                                }}
                              >
                                <Pencil /> Edit
                              </DropdownMenuItem>
                              {isAdmin && (
                                <>
                                  <DropdownMenuItem onSelect={() => setClaiming(r)}>
                                    <KeyRound /> Claim link
                                  </DropdownMenuItem>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    variant="destructive"
                                    disabled={count > 0}
                                    onSelect={() => setDeleting(r)}
                                  >
                                    <Trash2 />{' '}
                                    {count > 0 ? 'Has certificates, can’t delete' : 'Delete'}
                                  </DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={query.data.total}
              onPageChange={(p) => set({ page: p })}
              noun="recipients"
            />
          </>
        )}
      </Panel>

      <RecipientDialog recipient={editing} open={dialogOpen} onOpenChange={setDialogOpen} />
      <ClaimInvitationDialog recipient={claiming} onClose={() => setClaiming(null)} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.fullName ?? 'recipient'}?`}
        description="This permanently removes the recipient. Recipients with certificates cannot be deleted."
        confirmLabel="Delete recipient"
        destructive
        pending={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => {
              toast.success('Recipient deleted');
              setDeleting(null);
            },
            onError: (err) => toast.error(errorMessage(err)),
          })
        }
      />
    </>
  );
}
