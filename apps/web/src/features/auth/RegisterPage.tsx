import { PASSWORD_MIN_LENGTH, registerSchema } from '@certichain/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Field, FormError } from '@/components/form';
import { applyApiErrors } from '@/lib/formErrors';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AuthLayout } from '@/layouts/AuthLayout';
import { api, errorMessage, isApiError } from '@/lib/api';
import type { Me } from '@/lib/types';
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
  const register = useMutation({
    mutationFn: (values: Output) => api.post<Me>('/api/auth/register', values),
    onSuccess: (me) => {
      setSession(me);
      toast.success('Account created. Your institution is awaiting approval.');
      navigate('/dashboard', { replace: true });
    },
    onError: (err) => applyApiErrors(err, form.setError),
  });

  return (
    <AuthLayout
      title="Create your institution account"
      description="A CertiChain administrator reviews every institution before it can issue certificates."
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
        onSubmit={form.handleSubmit((v) => register.mutate(v))}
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
          <Field
            label="Password"
            error={errors.admin?.password?.message}
            hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
          >
            <Input
              type="password"
              autoComplete="new-password"
              {...form.register('admin.password')}
            />
          </Field>
        </fieldset>
        <Button type="submit" className="h-9" disabled={register.isPending}>
          {register.isPending ? 'Creating account…' : 'Create account'}
        </Button>
      </form>
    </AuthLayout>
  );
}
