import { PasswordInput } from '@/components/ui/password-input';
import { forgotPasswordSchema, PASSWORD_MIN_LENGTH } from '@certichain/shared';
import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { Field, FormError } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api, errorMessage } from '@/lib/api';
import { AuthLayout } from '@/layouts/AuthLayout';

/** Same words whether or not the address has an account. */
export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: (e: string) => api.post('/api/auth/forgot-password', { email: e }),
  });

  function submit(ev: FormEvent) {
    ev.preventDefault();
    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      setError('Enter a valid email address');
      return;
    }
    setError(null);
    send.mutate(parsed.data.email);
  }

  return (
    <AuthLayout
      title="Reset your password"
      description="Enter the email address of your account and we will send you a reset link."
      footer={<Link to="/login">Back to sign in</Link>}
    >
      {send.isSuccess ? (
        <div role="status" className="rounded-lg border bg-muted/40 p-4 text-sm">
          <p className="font-medium">Check your email</p>
          <p className="mt-1 text-muted-foreground">
            If an account exists for that address, a reset link is on its way. It works once and
            expires in about an hour. Accounts that sign in with a wallet have no password to reset.
          </p>
        </div>
      ) : (
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <Field label="Email" error={error ?? undefined}>
            <Input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          {send.isError && <FormError message={errorMessage(send.error)} />}
          <Button type="submit" disabled={send.isPending}>
            {send.isPending ? 'Sending…' : 'Send reset link'}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const { token = '' } = useParams();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const reset = useMutation({
    mutationFn: (p: string) => api.post('/api/auth/reset-password', { token, password: p }),
  });

  function submit(ev: FormEvent) {
    ev.preventDefault();
    if (password.length < PASSWORD_MIN_LENGTH) {
      setProblem(`Use at least ${PASSWORD_MIN_LENGTH} characters`);
    } else if (password !== confirm) {
      setProblem('The two passwords do not match');
    } else {
      setProblem(null);
      reset.mutate(password);
    }
  }

  return (
    <AuthLayout
      title="Choose a new password"
      description="You will be signed out everywhere and can sign in again with the new password."
    >
      {reset.isSuccess ? (
        <div role="status" className="grid gap-3 text-sm">
          <p className="rounded-lg border bg-muted/40 p-4">
            Your password was changed. All other sessions were ended.
          </p>
          <Button asChild>
            <Link to="/login">Sign in</Link>
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <Field label="New password" error={problem ?? undefined}>
            <PasswordInput
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Field label="Confirm new password">
            <PasswordInput
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </Field>
          {reset.isError && (
            <div role="alert" className="grid gap-2 text-sm text-destructive">
              <p>{errorMessage(reset.error)}</p>
              <Link className="underline" to="/forgot-password">
                Request a new link
              </Link>
            </div>
          )}
          <Button type="submit" disabled={reset.isPending}>
            {reset.isPending ? 'Saving…' : 'Change password'}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

export function VerifyEmailPage() {
  const { token = '' } = useParams();
  const verify = useMutation({ mutationFn: () => api.post('/api/auth/verify-email', { token }) });
  return (
    <AuthLayout title="Confirm your email" description="Confirming proves this address is yours.">
      {verify.isSuccess ? (
        <div role="status" className="grid gap-3 text-sm">
          <p className="rounded-lg border bg-muted/40 p-4">Your email address is confirmed.</p>
          <Button asChild>
            <Link to="/login">Continue</Link>
          </Button>
        </div>
      ) : (
        <div className="grid gap-3">
          {verify.isError && (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(verify.error)}
            </p>
          )}
          {/* A button, not an automatic request: mail scanners that open links must not use up the token */}
          <Button onClick={() => verify.mutate()} disabled={verify.isPending}>
            {verify.isPending ? 'Confirming…' : 'Confirm my email address'}
          </Button>
        </div>
      )}
    </AuthLayout>
  );
}
