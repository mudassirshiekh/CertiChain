import { createInvitationSchema } from '@certichain/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { MailPlus, MoreHorizontal, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { CopyButton, FilterBar, Pagination, SearchInput } from '@/components/controls';
import { Field, FormError } from '@/components/form';
import { applyApiErrors } from '@/lib/formErrors';
import { EmptyState, ErrorState, PageHeader, Panel, TableSkeleton } from '@/components/page';
import { InvitationStatusBadge, Pill } from '@/components/status';
import { ROLE_LABELS } from '@/lib/labels';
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
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useAuth } from '@/features/auth/auth';
import { errorMessage, isApiError } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/format';
import type { Invitation, User } from '@/lib/types';
import { useUrlState } from '@/lib/useUrlState';
import {
  useCreateInvitation,
  useInvitations,
  useRevokeInvitation,
  useUpdateUser,
  useUsers,
} from './api';

type InviteInput = z.input<typeof createInvitationSchema>;

function InviteDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const create = useCreateInvitation();
  const [link, setLink] = useState<string | null>(null);
  const form = useForm<InviteInput>({
    resolver: zodResolver(createInvitationSchema),
    defaultValues: { email: '', role: 'ISSUER' },
  });
  const close = (o: boolean) => {
    if (!o) {
      form.reset();
      create.reset();
      setLink(null);
    }
    onOpenChange(o);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{link ? 'Invitation created' : 'Invite a team member'}</DialogTitle>
          <DialogDescription>
            {link
              ? 'Send this link to them directly. It works once and expires in 7 days. For security it is shown only now.'
              : 'You’ll get a one-time link to share. Email delivery is not set up yet.'}
          </DialogDescription>
        </DialogHeader>
        {link ? (
          <div className="grid gap-4">
            <div className="flex items-center gap-1 rounded-lg border bg-muted/40 py-1 pr-1 pl-3">
              <code className="min-w-0 flex-1 truncate font-mono text-xs">{link}</code>
              <CopyButton value={link} label="Copy invitation link" />
            </div>
            <DialogFooter>
              <Button onClick={() => close(false)}>Done</Button>
            </DialogFooter>
          </div>
        ) : (
          <form
            noValidate
            className="grid gap-4"
            onSubmit={form.handleSubmit((input) =>
              create.mutate(input as z.output<typeof createInvitationSchema>, {
                onSuccess: (res) => setLink(res.inviteUrl),
                onError: (err) => {
                  if (isApiError(err) && err.code === 'EMAIL_IN_USE')
                    form.setError('email', { message: err.message });
                  else applyApiErrors(err, form.setError);
                },
              }),
            )}
          >
            <Field label="Email" error={form.formState.errors.email?.message}>
              <Input type="email" autoComplete="off" {...form.register('email')} />
            </Field>
            <Controller
              control={form.control}
              name="role"
              render={({ field }) => (
                <Field
                  label="Role"
                  hint={
                    field.value === 'INSTITUTION_ADMIN'
                      ? 'Admins can revoke certificates and manage the team.'
                      : 'Issuers can issue certificates and manage recipients.'
                  }
                >
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ISSUER">Issuer</SelectItem>
                      <SelectItem value="INSTITUTION_ADMIN">Admin</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              )}
            />
            <FormError
              message={
                create.isError &&
                !(
                  isApiError(create.error) &&
                  (create.error.fieldIssues.length || create.error.code === 'EMAIL_IN_USE')
                )
                  ? errorMessage(create.error)
                  : null
              }
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={create.isPending}>
                {create.isPending ? 'Creating…' : 'Create invitation'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

type UserAction = { user: User; kind: 'role' | 'disable' | 'enable' };

function MembersPanel() {
  const { user: me } = useAuth();
  const { values, page, set } = useUrlState(['search'] as const);
  const users = useUsers({ page, search: values.search || undefined });
  const update = useUpdateUser();
  const [action, setAction] = useState<UserAction | null>(null);

  const apply = () => {
    if (!action) return;
    const { user, kind } = action;
    const input =
      kind === 'role'
        ? {
            role:
              user.role === 'INSTITUTION_ADMIN'
                ? ('ISSUER' as const)
                : ('INSTITUTION_ADMIN' as const),
          }
        : { status: kind === 'disable' ? ('DISABLED' as const) : ('ACTIVE' as const) };
    update.mutate(
      { id: user.id, input },
      {
        onSuccess: () => {
          toast.success(`${user.name} updated`);
          setAction(null);
        },
        onError: (err) => {
          toast.error(errorMessage(err));
          setAction(null);
        },
      },
    );
  };

  const copy =
    action &&
    {
      role: {
        title:
          action.user.role === 'INSTITUTION_ADMIN'
            ? `Make ${action.user.name} an issuer?`
            : `Make ${action.user.name} an admin?`,
        description:
          action.user.role === 'INSTITUTION_ADMIN'
            ? 'They will no longer be able to revoke certificates, manage the team or view the activity log.'
            : 'Admins can revoke and reissue certificates, manage templates and the team, and view the activity log.',
        confirm: 'Change role',
      },
      disable: {
        title: `Deactivate ${action.user.name}?`,
        description:
          'They are signed out immediately and can no longer sign in. Certificates they issued stay valid.',
        confirm: 'Deactivate',
      },
      enable: {
        title: `Reactivate ${action.user.name}?`,
        description: 'They will be able to sign in again.',
        confirm: 'Reactivate',
      },
    }[action.kind];

  return (
    <Panel title="Members" bodyClassName="p-0">
      <FilterBar>
        <SearchInput
          value={values.search}
          onChange={(search) => set({ search })}
          placeholder="Search name or email"
          className="sm:w-72"
        />
      </FilterBar>
      {users.isLoading ? (
        <TableSkeleton columns={3} rows={4} />
      ) : users.isError ? (
        <ErrorState error={users.error} onRetry={() => users.refetch()} />
      ) : !users.data?.total ? (
        <EmptyState icon={UserRound} title="No members match your search" />
      ) : (
        <>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-5">Member</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead className="hidden md:table-cell">Last sign-in</TableHead>
                  <TableHead className="w-12 pr-5">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.data.data.map((u) => {
                  const isMe = u.id === me?.id;
                  return (
                    <TableRow key={u.id}>
                      <TableCell className="max-w-0 py-3 pl-5 sm:max-w-sm">
                        <span className="block truncate font-medium">
                          {u.name}{' '}
                          {isMe && <span className="font-normal text-muted-foreground">(you)</span>}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {u.email}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className="flex flex-wrap gap-1.5">
                          <Pill
                            dot={false}
                            tone={u.role === 'INSTITUTION_ADMIN' ? 'navy' : 'neutral'}
                          >
                            {ROLE_LABELS[u.role]}
                          </Pill>
                          {u.status === 'DISABLED' && <Pill tone="red">Deactivated</Pill>}
                        </span>
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground md:table-cell">
                        {u.lastLoginAt ? formatRelative(u.lastLoginAt) : 'Never'}
                      </TableCell>
                      <TableCell className="pr-5 text-right">
                        {isMe ? (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span tabIndex={0} className="inline-block">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  disabled
                                  aria-label="You can’t change your own account"
                                >
                                  <MoreHorizontal />
                                </Button>
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>
                              Another admin must change your role or status
                            </TooltipContent>
                          </Tooltip>
                        ) : (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={`Actions for ${u.name}`}
                              >
                                <MoreHorizontal />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                onSelect={() => setAction({ user: u, kind: 'role' })}
                              >
                                {u.role === 'INSTITUTION_ADMIN' ? 'Change to issuer' : 'Make admin'}
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              {u.status === 'ACTIVE' ? (
                                <DropdownMenuItem
                                  variant="destructive"
                                  onSelect={() => setAction({ user: u, kind: 'disable' })}
                                >
                                  Deactivate
                                </DropdownMenuItem>
                              ) : (
                                <DropdownMenuItem
                                  onSelect={() => setAction({ user: u, kind: 'enable' })}
                                >
                                  Reactivate
                                </DropdownMenuItem>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <Pagination
            page={page}
            pageSize={20}
            total={users.data.total}
            onPageChange={(p) => set({ page: p })}
            noun="members"
          />
        </>
      )}
      {copy && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setAction(null)}
          title={copy.title}
          description={copy.description}
          confirmLabel={copy.confirm}
          destructive={action?.kind === 'disable'}
          pending={update.isPending}
          onConfirm={apply}
        />
      )}
    </Panel>
  );
}

function InvitationsPanel({ onInvite }: { onInvite: () => void }) {
  const query = useInvitations();
  const revoke = useRevokeInvitation();
  const [target, setTarget] = useState<Invitation | null>(null);

  return (
    <Panel
      title="Invitations"
      description="Pending links expire after 7 days. Re-inviting an email replaces its previous link."
      bodyClassName="p-0"
    >
      {query.isLoading ? (
        <TableSkeleton columns={3} rows={3} />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : !query.data?.data.length ? (
        <EmptyState
          icon={MailPlus}
          title="No invitations yet"
          action={
            <Button variant="outline" onClick={onInvite}>
              Invite someone
            </Button>
          }
        />
      ) : (
        <ul className="divide-y">
          {query.data.data.map((inv) => (
            <li
              key={inv.id}
              className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{inv.email}</p>
                <p className="text-xs text-muted-foreground">
                  {ROLE_LABELS[inv.role]} · invited by {inv.invitedBy.name}{' '}
                  {formatRelative(inv.createdAt)}
                  {inv.status === 'PENDING' && ` · expires ${formatDate(inv.expiresAt)}`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <InvitationStatusBadge status={inv.status} />
                {inv.status === 'PENDING' && (
                  <Button variant="ghost" size="sm" onClick={() => setTarget(inv)}>
                    Revoke
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={!!target}
        onOpenChange={(o) => !o && setTarget(null)}
        title="Revoke this invitation?"
        description={`The link sent to ${target?.email} will stop working.`}
        confirmLabel="Revoke invitation"
        destructive
        pending={revoke.isPending}
        onConfirm={() =>
          target &&
          revoke.mutate(target.id, {
            onSuccess: () => {
              toast.success('Invitation revoked');
              setTarget(null);
            },
            onError: (e) => toast.error(errorMessage(e)),
          })
        }
      />
    </Panel>
  );
}

export function TeamPage() {
  const { isApproved } = useAuth();
  const [inviteOpen, setInviteOpen] = useState(false);
  const invite = (
    <Button onClick={() => setInviteOpen(true)} disabled={!isApproved}>
      <MailPlus /> Invite member
    </Button>
  );
  return (
    <>
      <PageHeader
        title="Team"
        description="People who can issue certificates on behalf of your institution."
        actions={
          isApproved ? (
            invite
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0}>{invite}</span>
              </TooltipTrigger>
              <TooltipContent>Available once your institution is approved</TooltipContent>
            </Tooltip>
          )
        }
      />
      <div className="grid gap-6">
        <MembersPanel />
        <InvitationsPanel onInvite={() => setInviteOpen(true)} />
      </div>
      <InviteDialog open={inviteOpen} onOpenChange={setInviteOpen} />
    </>
  );
}
