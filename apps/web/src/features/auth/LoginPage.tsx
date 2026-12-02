import { PasswordInput } from '@/components/ui/password-input';
import { loginSchema } from '@certichain/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { z } from 'zod';
import { Field, FormError } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AuthLayout } from '@/layouts/AuthLayout';
import { errorMessage, isApiError } from '@/lib/api';
import { failureKind } from '@/lib/availability';
import { SlowHint } from '@/components/server-status';
import { safeNext } from '@/lib/labels';
import { walletLogin } from '@/features/wallet/api';
import { MetaMaskPanel } from '@/features/wallet/MetaMaskPanel';
import { OrDivider } from '@/features/wallet/OrDivider';
import { homePathFor, useLogin, useSetSession } from './auth';

type Values = z.input<typeof loginSchema>;

export function LoginPage() {
  const login = useLogin();
  const setSession = useSetSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // A wallet that proved ownership but belongs to no account: offer sign-up or linking
  const [unlinked, setUnlinked] = useState(false);
  const [linkAfterLogin, setLinkAfterLogin] = useState(false);
  const form = useForm<Values, unknown, z.output<typeof loginSchema>>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });
  const { errors } = form.formState;
  const emailRef = useRef<HTMLInputElement | null>(null);

  const onSubmit = form.handleSubmit((values) =>
    login.mutate(values, {
      onSuccess: (me) =>
        navigate(linkAfterLogin ? '/settings' : (safeNext(params.get('next')) ?? homePathFor(me)), {
          replace: true,
        }),
    }),
  );

  return (
    <AuthLayout
      title="Sign in"
      description="Issue and manage blockchain-verifiable certificates."
      footer={
        <>
          New institution?{' '}
          <Link
            to="/register"
            className="font-medium text-foreground underline-offset-4 hover:underline"
          >
            Create an account
          </Link>
          {' · '}
          <Link
            to="/student/login"
            className="font-medium text-foreground underline-offset-4 hover:underline"
          >
            Student sign in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="grid gap-4">
        <FormError message={login.isError ? errorMessage(login.error) : null} />
        {login.isError && !failureKind(login.error) && (
          <p className="text-xs text-muted-foreground">
            Use your account email (the work email you registered with), not the institution contact
            email. Accounts created with MetaMask need a password set in Settings first.
          </p>
        )}
        <Field label="Email" error={errors.email?.message}>
          <Input
            type="email"
            autoComplete="username"
            autoFocus
            {...form.register('email')}
            ref={(el) => {
              form.register('email').ref(el);
              emailRef.current = el;
            }}
          />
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
          setUnlinked(false);
          const me = await walletLogin(proof);
          setSession(me);
          navigate(safeNext(params.get('next')) ?? homePathFor(me), { replace: true });
        }}
        onError={(err) => {
          if (isApiError(err) && err.code === 'WALLET_NOT_LINKED') {
            setUnlinked(true);
            return true;
          }
          return false;
        }}
      />
      {unlinked && (
        <div role="alert" className="mt-3 grid gap-3 rounded-lg border bg-muted/40 p-3 text-sm">
          <p>
            <span className="font-medium">
              This wallet isn’t linked to a CertiChain account yet.
            </span>{' '}
            Choose what you’d like to do:
          </p>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm">
              <Link to="/register?method=wallet">Create an institution account</Link>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setLinkAfterLogin(true);
                emailRef.current?.focus();
              }}
            >
              I have an account: sign in, then link this wallet
            </Button>
          </div>
          {linkAfterLogin && (
            <p className="text-xs text-muted-foreground">
              Sign in with your email above. We’ll take you to Settings, where you can link your
              MetaMask wallet. Invited to an institution? Open your invitation link instead.
            </p>
          )}
        </div>
      )}
    </AuthLayout>
  );
}
