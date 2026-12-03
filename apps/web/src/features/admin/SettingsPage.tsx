import { PasswordInput } from '@/components/ui/password-input';
import {
  changePasswordSchema,
  institutionNameSchema,
  emailSchema,
  websiteSchema,
  PASSWORD_MIN_LENGTH,
} from '@certichain/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { HashValue } from '@/components/controls';
import { Field, FormError } from '@/components/form';
import { applyApiErrors } from '@/lib/formErrors';
import { DetailItem, PageHeader, Panel } from '@/components/page';
import { InstitutionStatusBadge } from '@/components/status';
import { ROLE_LABELS } from '@/lib/labels';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/features/auth/auth';
import { errorMessage, isApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import type { Institution } from '@/lib/types';
import { SetPasswordPanel, WalletsPanel } from '@/features/wallet/SignInMethodsPanels';
import { SigningModePanel, WalletPermissionsPanel } from '@/features/wallet/WalletPermissionsPanel';
import { PublicProfilePanel } from './PublicProfilePanel';
import { useChangePassword, useUpdateInstitution } from './api';

const institutionForm = z.object({
  name: institutionNameSchema,
  contactEmail: emailSchema,
  website: websiteSchema,
});
type InstitutionInput = z.input<typeof institutionForm>;
type InstitutionOutput = z.output<typeof institutionForm>;

function InstitutionPanel({
  institution,
  editable,
}: {
  institution: Institution;
  editable: boolean;
}) {
  const update = useUpdateInstitution();
  const defaults: InstitutionInput = {
    name: institution.name,
    contactEmail: institution.contactEmail,
    website: institution.website ?? '',
  };
  const form = useForm<InstitutionInput, unknown, InstitutionOutput>({
    resolver: zodResolver(institutionForm),
    values: defaults,
  });
  const { errors, isDirty } = form.formState;
  // The API enforces the same rule: a reviewed identity changes only through the platform admin
  const locked = !institution.isDemo && institution.status !== 'PENDING';
  const canEdit = editable && !locked;

  return (
    <Panel
      title="Institution"
      description={
        locked
          ? 'Your name, contact email and website were reviewed and are locked. To change them, contact CertiChain: a platform administrator checks the evidence and applies the change.'
          : editable
            ? 'Your institution name appears on every certificate issued from now on.'
            : 'Only admins can change these details.'
      }
    >
      <form
        noValidate
        className="grid gap-4"
        onSubmit={form.handleSubmit((v) =>
          update.mutate(
            { name: v.name, contactEmail: v.contactEmail, website: v.website ?? null },
            {
              onSuccess: () => toast.success('Institution details saved'),
              onError: (err) => applyApiErrors(err, form.setError),
            },
          ),
        )}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" error={errors.name?.message}>
            <Input disabled={!canEdit} {...form.register('name')} />
          </Field>
          <Field label="Contact email" error={errors.contactEmail?.message}>
            <Input type="email" disabled={!canEdit} {...form.register('contactEmail')} />
          </Field>
          <Field label="Website" optional error={errors.website?.message}>
            <Input
              type="url"
              placeholder="https://"
              disabled={!canEdit}
              {...form.register('website')}
            />
          </Field>
        </div>
        <dl className="grid gap-5 border-t pt-4 sm:grid-cols-3">
          <DetailItem label="Status">
            <InstitutionStatusBadge status={institution.status} />
          </DetailItem>
          <DetailItem label="Approved">{formatDate(institution.approvedAt)}</DetailItem>
          <DetailItem label="On-chain issuer ID">
            <HashValue value={institution.onchainIssuerId} label="issuer ID" />
          </DetailItem>
        </dl>
        {canEdit && (
          <>
            <FormError
              message={
                update.isError && !(isApiError(update.error) && update.error.fieldIssues.length)
                  ? errorMessage(update.error)
                  : null
              }
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={!isDirty || update.isPending}
                onClick={() => form.reset(defaults)}
              >
                Discard
              </Button>
              <Button type="submit" disabled={!isDirty || update.isPending}>
                {update.isPending ? 'Saving…' : 'Save changes'}
              </Button>
            </div>
          </>
        )}
      </form>
    </Panel>
  );
}

type PasswordInput = z.input<typeof changePasswordSchema> & { confirm: string };

function PasswordPanel() {
  const { user } = useAuth();
  const change = useChangePassword();
  const schema = changePasswordSchema
    .and(z.object({ confirm: z.string() }))
    .refine((v) => v.confirm === v.newPassword, {
      path: ['confirm'],
      message: 'Passwords do not match',
    });
  const form = useForm<PasswordInput>({
    resolver: zodResolver(schema),
    defaultValues: { currentPassword: '', newPassword: '', confirm: '' },
  });
  const { errors } = form.formState;

  return (
    <Panel
      title="Password"
      description="Changing your password signs you out on all other devices."
    >
      <form
        noValidate
        className="grid gap-4 sm:max-w-md"
        onSubmit={form.handleSubmit(({ currentPassword, newPassword }) => {
          if (change.isPending) return; // no double submission
          change.mutate(
            { currentPassword, newPassword },
            {
              onSuccess: () => form.reset(),
              onError: (err) => applyApiErrors(err, form.setError),
            },
          );
        })}
      >
        {user && (
          <>
            <p className="text-sm text-muted-foreground">
              Signed in as <span className="font-medium text-foreground">{user.email}</span>.
            </p>
            <input
              type="text"
              name="username"
              autoComplete="username"
              value={user.email}
              readOnly
              tabIndex={-1}
              aria-hidden
              className="sr-only"
            />
          </>
        )}
        <Field label="Current password" error={errors.currentPassword?.message}>
          <PasswordInput autoComplete="current-password" {...form.register('currentPassword')} />
        </Field>
        <Field
          label="New password"
          error={errors.newPassword?.message}
          hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
        >
          <PasswordInput autoComplete="new-password" {...form.register('newPassword')} />
        </Field>
        <Field label="Confirm new password" error={errors.confirm?.message}>
          <PasswordInput autoComplete="new-password" {...form.register('confirm')} />
        </Field>
        <FormError
          message={
            change.isError && !(isApiError(change.error) && change.error.fieldIssues.length)
              ? errorMessage(change.error)
              : null
          }
        />
        <div>
          <Button type="submit" disabled={change.isPending}>
            {change.isPending ? 'Changing…' : 'Change password'}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

export function SettingsPage() {
  const { me, user, institution, isAdmin } = useAuth();
  if (!user || !me) return null;
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid gap-6">
        <Panel title="Your account">
          <dl className="grid gap-5 sm:grid-cols-3">
            <DetailItem label="Name">{user.name}</DetailItem>
            <DetailItem label="Email">{user.email}</DetailItem>
            <DetailItem label="Role">{ROLE_LABELS[user.role]}</DetailItem>
          </dl>
        </Panel>
        {institution && <InstitutionPanel institution={institution} editable={isAdmin} />}
        {isAdmin && institution && <PublicProfilePanel institution={institution} />}
        {me.authMethods.password ? <PasswordPanel /> : <SetPasswordPanel />}
        <WalletsPanel />
        {isAdmin && institution && (
          <>
            <WalletPermissionsPanel />
            <SigningModePanel />
          </>
        )}
      </div>
    </>
  );
}
