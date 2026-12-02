import { PasswordInput } from '@/components/ui/password-input';
import { acceptInvitationSchema, PASSWORD_MIN_LENGTH } from '@certichain/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { MailX } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Field, FormError } from '@/components/form';
import { applyApiErrors } from '@/lib/formErrors';
import { EmptyState } from '@/components/page';
import { ROLE_LABELS } from '@/lib/labels';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { AuthLayout } from '@/layouts/AuthLayout';
import { api, errorMessage } from '@/lib/api';
import { formatDate } from '@/lib/format';
import type { Me, PublicInvitation } from '@/lib/types';
import { MetaMaskPanel } from '@/features/wallet/MetaMaskPanel';
import { SignInMethodChoice, type SignInMethod } from '@/features/wallet/SignInMethodChoice';
import { useSetSession } from './auth';

type Values = z.input<typeof acceptInvitationSchema>;

export function AcceptInvitePage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const setSession = useSetSession();
  const invitation = useQuery({
    queryKey: ['invitation', token],
    queryFn: ({ signal }) =>
      api.get<PublicInvitation>(
        `/api/auth/invitations/${encodeURIComponent(token)}`,
        undefined,
        signal,
      ),
    retry: false,
  });
  const form = useForm<Values>({
    resolver: zodResolver(acceptInvitationSchema),
    defaultValues: { name: '', password: '' },
  });
  const [method, setMethod] = useState<SignInMethod>('password');
  const onAccepted = (me: Me) => {
    setSession(me);
    toast.success(`Welcome to ${me.institution?.name ?? 'CertiChain'}`);
    navigate('/dashboard', { replace: true });
  };
  const accept = useMutation({
    mutationFn: (values: Values) =>
      api.post<Me>(`/api/auth/invitations/${encodeURIComponent(token)}/accept`, values),
    onSuccess: onAccepted,
    onError: (err) => applyApiErrors(err, form.setError),
  });

  if (invitation.isLoading) {
    return (
      <AuthLayout title="Join your institution">
        <div className="grid gap-3" aria-busy="true">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-9" />
          <Skeleton className="h-9" />
        </div>
      </AuthLayout>
    );
  }

  if (invitation.isError || !invitation.data) {
    return (
      <AuthLayout title="Invitation unavailable">
        <EmptyState
          icon={MailX}
          title={errorMessage(invitation.error, 'This invitation link is invalid.')}
          description="Ask your institution administrator to send you a new invitation."
          action={
            <Button asChild variant="outline">
              <Link to="/login">Go to sign in</Link>
            </Button>
          }
          className="py-6"
        />
      </AuthLayout>
    );
  }

  const inv = invitation.data;
  const { errors } = form.formState;
  return (
    <AuthLayout
      title={`Join ${inv.institution.name}`}
      description={
        <>
          You were invited as{' '}
          <strong className="font-medium text-foreground">{ROLE_LABELS[inv.role]}</strong>. This
          link expires on {formatDate(inv.expiresAt)}.
        </>
      }
    >
      <form
        onSubmit={(e) =>
          method === 'password'
            ? void form.handleSubmit((v) => accept.mutate(v))(e)
            : e.preventDefault()
        }
        noValidate
        className="grid gap-4"
      >
        <FormError
          message={
            accept.isError && !form.formState.errors.name && !form.formState.errors.password
              ? errorMessage(accept.error)
              : null
          }
        />
        <Field label="Email">
          <Input value={inv.email} readOnly disabled />
        </Field>
        <Field label="Full name" error={errors.name?.message}>
          <Input autoComplete="name" autoFocus {...form.register('name')} />
        </Field>
        <SignInMethodChoice value={method} onChange={setMethod} />
        {method === 'password' ? (
          <>
            <Field
              label="Choose a password"
              error={errors.password?.message}
              hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
            >
              <PasswordInput autoComplete="new-password" {...form.register('password')} />
            </Field>
            <Button type="submit" variant="brand" className="mt-1 h-10" disabled={accept.isPending}>
              {accept.isPending ? 'Creating your account…' : 'Accept invitation'}
            </Button>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            You’ll sign in by signing a message with MetaMask. Your role comes from this invitation
            only.
          </p>
        )}
      </form>
      {method === 'wallet' && (
        <MetaMaskPanel
          className="mt-4"
          purpose="SIGNUP"
          actionLabel="Accept with MetaMask"
          beforeStart={() => form.trigger('name')}
          onProof={async (proof) => {
            try {
              const me = await api.post<Me>(
                `/api/auth/invitations/${encodeURIComponent(token)}/accept-wallet`,
                { name: form.getValues('name'), proof },
              );
              onAccepted(me);
            } catch (err) {
              applyApiErrors(err, form.setError);
              throw err;
            }
          }}
        />
      )}
    </AuthLayout>
  );
}
