import { PasswordInput } from '@/components/ui/password-input';
import { PASSWORD_MIN_LENGTH, registerSchema } from '@certichain/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Field, FormError } from '@/components/form';
import { applyApiErrors } from '@/lib/formErrors';
import { SlowHint } from '@/components/server-status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AuthLayout } from '@/layouts/AuthLayout';
import { useAuthConfig } from './useAuthConfig';
import { api, errorMessage, isApiError } from '@/lib/api';
import type { Me } from '@/lib/types';
import { MetaMaskPanel } from '@/features/wallet/MetaMaskPanel';
import { SignInMethodChoice, type SignInMethod } from '@/features/wallet/SignInMethodChoice';
import { useSetSession } from './auth';

type Input = z.input<typeof registerSchema>;
type Output = z.output<typeof registerSchema>;

export function RegisterPage() {
  const setSession = useSetSession();
  const navigate = useNavigate();
  const form = useForm<Input, unknown, Output>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      institution: { name: '', contactEmail: '', website: '' },
      admin: { name: '', email: '', password: '' },
    },
  });
  const { errors } = form.formState;
  // /register?method=wallet (from the sign-in page's "create an account with this wallet" option)
  const [params] = useSearchParams();
  const demoMode = useAuthConfig().data?.demoMode === true;
  const [method, setMethod] = useState<SignInMethod>(
    params.get('method') === 'wallet' ? 'wallet' : 'password',
  );
  const onRegistered = (me: Me) => {
    setSession(me);
    toast.success('Account created. Your institution is awaiting approval.');
    navigate('/dashboard', { replace: true });
  };
  const register = useMutation({
    mutationFn: (values: Output) => api.post<Me>('/api/auth/register', values),
    onSuccess: onRegistered,
    onError: (err) => applyApiErrors(err, form.setError),
  });

  return (
    <AuthLayout
      title="Create your institution account"
      description={
        demoMode
          ? 'Demo sandbox: your account is approved automatically so you can try CertiChain.'
          : 'A CertiChain administrator reviews every institution before it can issue certificates.'
      }
      footer={
        <>
          Already have an account?{' '}
          <Link
            to="/login"
            className="font-medium text-foreground underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        </>
      }
    >
      <form
        onSubmit={(e) =>
          method === 'password'
            ? void form.handleSubmit((v) => register.mutate(v))(e)
            : e.preventDefault()
        }
        noValidate
        className="grid gap-5"
      >
        <FormError
          message={
            register.isError && !(isApiError(register.error) && register.error.fieldIssues.length)
              ? errorMessage(register.error)
              : null
          }
        />
        <fieldset className="grid gap-4">
          <legend className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Institution
          </legend>
          <Field label="Institution name" error={errors.institution?.name?.message}>
            <Input autoComplete="organization" {...form.register('institution.name')} />
          </Field>
          <Field
            label="Contact email"
            error={errors.institution?.contactEmail?.message}
            hint="Shown to CertiChain for verification only."
          >
            <Input type="email" {...form.register('institution.contactEmail')} />
          </Field>
          <Field label="Website" optional error={errors.institution?.website?.message}>
            <Input type="url" placeholder="https://" {...form.register('institution.website')} />
          </Field>
        </fieldset>
        <fieldset className="grid gap-4">
          <legend className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Your administrator account
          </legend>
          <Field label="Full name" error={errors.admin?.name?.message}>
            <Input autoComplete="name" {...form.register('admin.name')} />
          </Field>
          <Field label="Work email" error={errors.admin?.email?.message}>
            <Input type="email" autoComplete="email" {...form.register('admin.email')} />
          </Field>
          {demoMode && (
            <p role="note" className="rounded-lg border bg-red-soft px-3 py-2 text-xs text-red-ink">
              Demo Mode is on. This creates an unverified sandbox institution: its certificates are
              labelled test records and are not valid credentials.
            </p>
          )}
          <SignInMethodChoice value={method} onChange={setMethod} />
          {method === 'password' ? (
            <Field
              label="Password"
              error={errors.admin?.password?.message}
              hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
            >
              <PasswordInput autoComplete="new-password" {...form.register('admin.password')} />
            </Field>
          ) : (
            <p className="text-sm text-muted-foreground">
              You’ll sign in by signing a message with MetaMask. You can add a password later in
              Settings.
            </p>
          )}
        </fieldset>
        {method === 'password' && (
          <Button type="submit" className="h-9" disabled={register.isPending}>
            {register.isPending ? 'Creating account…' : 'Create account'}
          </Button>
        )}
        <SlowHint active={register.isPending} />
      </form>
      {method === 'wallet' && (
        <MetaMaskPanel
          className="mt-5"
          purpose="SIGNUP"
          actionLabel="Create account with MetaMask"
          beforeStart={() =>
            form.trigger([
              'institution.name',
              'institution.contactEmail',
              'institution.website',
              'admin.name',
              'admin.email',
            ])
          }
          onProof={async (proof) => {
            const { institution, admin } = form.getValues();
            try {
              const me = await api.post<Me>('/api/auth/wallet/register', {
                proof,
                institution,
                admin: { name: admin.name, email: admin.email },
              });
              onRegistered(me);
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
