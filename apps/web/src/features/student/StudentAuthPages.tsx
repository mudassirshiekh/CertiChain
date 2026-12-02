import { PasswordInput } from '@/components/ui/password-input';
import { loginSchema, studentRegisterSchema } from '@certichain/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { z } from 'zod';
import { Field, FormError } from '@/components/form';
import { SlowHint } from '@/components/server-status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { homePathFor, useLogin, useSetSession } from '@/features/auth/auth';
import { walletLogin } from '@/features/wallet/api';
import { MetaMaskPanel } from '@/features/wallet/MetaMaskPanel';
import { OrDivider } from '@/features/wallet/OrDivider';
import { SignInMethodChoice, type SignInMethod } from '@/features/wallet/SignInMethodChoice';
import { AuthLayout } from '@/layouts/AuthLayout';
import { api, errorMessage } from '@/lib/api';
import { applyApiErrors } from '@/lib/formErrors';
import { safeNext } from '@/lib/labels';
import type { Me } from '@/lib/types';

const linkClass = 'font-medium text-foreground underline-offset-4 hover:underline';

/** Keeps the claim link (or another safe page) across sign-in and sign-up. */
const nextQuery = (next: string | null) => (next ? `?next=${encodeURIComponent(next)}` : '');

export function StudentLoginPage() {
  const login = useLogin();
  const setSession = useSetSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const form = useForm<z.input<typeof loginSchema>, unknown, z.output<typeof loginSchema>>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });
  const { errors } = form.formState;
  const [walletError, setWalletError] = useState<string | null>(null);
  return (
    <AuthLayout
      title="Student sign in"
      description="Open your certificates, verify them and share proof of what you have earned."
      footer={
        <>
          New here?{' '}
          <Link to={`/student/register${nextQuery(next)}`} className={linkClass}>
            Create a student account
          </Link>
          {' · '}
          <Link to="/login" className={linkClass}>
            Institution sign in
          </Link>
        </>
      }
    >
      <form
        noValidate
        className="grid gap-4"
        onSubmit={form.handleSubmit((v) =>
          login.mutate(v, {
            onSuccess: (me) => navigate(next ?? homePathFor(me), { replace: true }),
          }),
        )}
      >
        <FormError message={login.isError ? errorMessage(login.error) : null} />
        <Field label="Email" error={errors.email?.message}>
          <Input type="email" autoComplete="username" autoFocus {...form.register('email')} />
        </Field>
        <Field label="Password" error={errors.password?.message}>
          <PasswordInput autoComplete="current-password" {...form.register('password')} />
        </Field>
        <Link to="/forgot-password" className="-mt-2 w-fit text-xs text-muted-foreground underline">
          Forgot your password?
        </Link>
        <Button type="submit" variant="brand" className="mt-1 h-10" disabled={login.isPending}>
          {login.isPending ? 'Signing in…' : 'Sign in'}
        </Button>
        <SlowHint active={login.isPending} />
      </form>
      <OrDivider />
      <MetaMaskPanel
        purpose="LOGIN"
        actionLabel="Sign in with MetaMask"
        onProof={async (proof) => {
          setWalletError(null);
          const me = await walletLogin(proof);
          setSession(me);
          navigate(next ?? homePathFor(me), { replace: true });
        }}
        onError={(err) => {
          setWalletError(errorMessage(err));
          return false;
        }}
      />
      {walletError && (
        <p className="mt-2 text-xs text-muted-foreground">
          If this wallet is not linked to an account yet, create a student account with MetaMask
          first.
        </p>
      )}
    </AuthLayout>
  );
}

export function StudentRegisterPage() {
  const setSession = useSetSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [method, setMethod] = useState<SignInMethod>('password');
  const form = useForm<
    z.input<typeof studentRegisterSchema>,
    unknown,
    z.output<typeof studentRegisterSchema>
  >({
    resolver: zodResolver(studentRegisterSchema),
    defaultValues: { name: '', email: '', password: '' },
  });
  const { errors } = form.formState;
  const done = (me: Me) => {
    setSession(me);
    navigate(next ?? '/student', { replace: true });
  };
  const register = useMutation({
    mutationFn: (v: z.output<typeof studentRegisterSchema>) =>
      api.post<Me>('/api/auth/student/register', v),
    onSuccess: done,
    onError: (err) => applyApiErrors(err, form.setError),
  });
  return (
    <AuthLayout
      title="Create a student account"
      description="A personal account for the certificates you have earned. It has no institution tools."
      footer={
        <>
          Already registered?{' '}
          <Link to={`/student/login${nextQuery(next)}`} className={linkClass}>
            Sign in
          </Link>
          {' · '}
          <Link to="/register" className={linkClass}>
            Institution sign up
          </Link>
        </>
      }
    >
      <form
        noValidate
        className="grid gap-4"
        onSubmit={(e) =>
          method === 'password'
            ? void form.handleSubmit((v) => register.mutate(v))(e)
            : e.preventDefault()
        }
      >
        <Field label="Full name" error={errors.name?.message}>
          <Input autoComplete="name" {...form.register('name')} />
        </Field>
        <Field
          label="Email"
          error={errors.email?.message}
          hint="Use the email address your institution has on file for you: claim links only work for it."
        >
          <Input type="email" autoComplete="email" {...form.register('email')} />
        </Field>
        <SignInMethodChoice value={method} onChange={setMethod} />
        {method === 'password' ? (
          <>
            <Field label="Password" error={errors.password?.message}>
              <PasswordInput autoComplete="new-password" {...form.register('password')} />
            </Field>
            <Button type="submit" className="h-9" disabled={register.isPending}>
              {register.isPending ? 'Creating account…' : 'Create account'}
            </Button>
            <SlowHint active={register.isPending} />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            You’ll sign in by signing a message with MetaMask. Nothing is sent to the blockchain.
          </p>
        )}
      </form>
      {method === 'wallet' && (
        <MetaMaskPanel
          className="mt-5"
          purpose="SIGNUP"
          actionLabel="Create account with MetaMask"
          beforeStart={() => form.trigger(['name', 'email'])}
          onProof={async (proof) => {
            const { name, email } = form.getValues();
            try {
              done(await api.post<Me>('/api/auth/student/wallet-register', { proof, name, email }));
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
