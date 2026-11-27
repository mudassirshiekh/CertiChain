import { createCertificateSchema } from '@certichain/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft, Eye } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Field, FormError } from '@/components/form';
import { applyApiErrors } from '@/lib/formErrors';
import { PageHeader, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { Forbidden } from '@/features/auth/guards';
import { useAuth } from '@/features/auth/auth';
import { errorMessage, isApiError } from '@/lib/api';
import { todayIso } from '@/lib/format';
import type { Recipient } from '@/lib/types';
import { useTemplates } from '../templates/api';
import { openTemplatePreview } from '../templates/preview';
import { useIssueCertificate } from './api';
import { RecipientPicker } from './RecipientPicker';

type Input = z.input<typeof createCertificateSchema>;
type Output = z.output<typeof createCertificateSchema>;

export function IssueCertificatePage() {
  const { isApproved } = useAuth();
  const navigate = useNavigate();
  const templates = useTemplates();
  const issue = useIssueCertificate();
  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [recipient, setRecipient] = useState<Recipient | null>(null);

  const form = useForm<Input, unknown, Output>({
    resolver: zodResolver(createCertificateSchema),
    defaultValues: { title: '', description: '', grade: '', issueDate: todayIso(), expiryDate: '' },
  });
  const { errors } = form.formState;
  const selectedTemplateId = useWatch({ control: form.control, name: 'templateId' });

  if (!isApproved) {
    return (
      <Forbidden message="Certificates can be issued once CertiChain approves your institution." />
    );
  }

  function switchMode(next: string) {
    const m = next as 'existing' | 'new';
    setMode(m);
    form.clearErrors(['recipientId', 'recipient']);
    if (m === 'existing') {
      form.setValue('recipient', undefined);
      form.setValue('recipientId', recipient?.id);
    } else {
      form.setValue('recipientId', undefined);
      form.setValue('recipient', { fullName: '', email: '', externalRef: '' });
    }
  }

  const onSubmit = form.handleSubmit((values) =>
    issue.mutate(values, {
      onSuccess: (c) => {
        toast.success(`Certificate ${c.code} created`, {
          description: 'It is being anchored on the blockchain. This usually takes under a minute.',
        });
        navigate(`/certificates/${c.id}`);
      },
      onError: (err) => applyApiErrors(err, form.setError),
    }),
  );

  const generalError =
    issue.isError && !(isApiError(issue.error) && issue.error.fieldIssues.length)
      ? errorMessage(issue.error)
      : null;
  const defaultTemplate = templates.data?.find((t) => t.isDefault);

  return (
    <>
      <PageHeader
        eyebrow={
          <Link to="/certificates" className="inline-flex items-center gap-1 hover:text-foreground">
            <ArrowLeft className="size-3.5" /> Certificates
          </Link>
        }
        title="Issue a certificate"
        description="The certificate PDF is generated immediately; its fingerprint is then anchored on the blockchain."
      />
      <form onSubmit={onSubmit} noValidate className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="grid gap-6">
          <Panel title="Recipient">
            <Tabs value={mode} onValueChange={switchMode} className="mb-4">
              <TabsList>
                <TabsTrigger value="existing">Existing recipient</TabsTrigger>
                <TabsTrigger value="new">New recipient</TabsTrigger>
              </TabsList>
            </Tabs>
            {mode === 'existing' ? (
              <div className="grid gap-1.5">
                <RecipientPicker
                  value={recipient}
                  invalid={!!errors.recipientId}
                  onChange={(r) => {
                    setRecipient(r);
                    form.setValue('recipientId', r?.id, {
                      shouldValidate: form.formState.isSubmitted,
                    });
                  }}
                />
                {errors.recipientId && (
                  <p role="alert" className="text-xs text-destructive">
                    {errors.recipientId.message}
                  </p>
                )}
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Full name" error={errors.recipient?.fullName?.message}>
                  <Input autoComplete="off" {...form.register('recipient.fullName')} />
                </Field>
                <Field label="Email" error={errors.recipient?.email?.message}>
                  <Input type="email" autoComplete="off" {...form.register('recipient.email')} />
                </Field>
                <Field
                  label="Reference"
                  optional
                  hint="e.g. student number"
                  error={errors.recipient?.externalRef?.message}
                >
                  <Input {...form.register('recipient.externalRef')} />
                </Field>
              </div>
            )}
          </Panel>

          <Panel title="Certificate details">
            <div className="grid gap-4">
              <Field
                label="Title"
                hint="Course, programme or achievement, as it should appear on the certificate."
                error={errors.title?.message}
              >
                <Input
                  placeholder="Bachelor of Science in Computer Science"
                  {...form.register('title')}
                />
              </Field>
              <Field label="Description" optional error={errors.description?.message}>
                <Textarea rows={3} {...form.register('description')} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Grade" optional error={errors.grade?.message}>
                  <Input placeholder="e.g. Distinction" {...form.register('grade')} />
                </Field>
                <Field label="Issue date" error={errors.issueDate?.message}>
                  <Input type="date" max={todayIso()} {...form.register('issueDate')} />
                </Field>
                <Field label="Expiry date" optional error={errors.expiryDate?.message}>
                  <Input type="date" {...form.register('expiryDate')} />
                </Field>
              </div>
            </div>
          </Panel>
        </div>

        <div className="grid content-start gap-6">
          <Panel title="Template">
            <Controller
              control={form.control}
              name="templateId"
              render={({ field }) => (
                <Field
                  label="Design"
                  error={errors.templateId?.message}
                  hint={defaultTemplate ? `Default: ${defaultTemplate.name}` : undefined}
                >
                  <Select
                    value={field.value ?? defaultTemplate?.id ?? ''}
                    onValueChange={field.onChange}
                    disabled={templates.isLoading}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue
                        placeholder={
                          templates.isLoading ? 'Loading templates…' : 'Choose a template'
                        }
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {templates.data?.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          {t.name}
                          {t.isDefault ? ' (default)' : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
            />
            {templates.isError && (
              <p className="mt-2 text-xs text-destructive">{errorMessage(templates.error)}</p>
            )}
            <Button
              type="button"
              variant="outline"
              className="mt-3 w-full"
              disabled={!(selectedTemplateId ?? defaultTemplate?.id)}
              onClick={() => void openTemplatePreview((selectedTemplateId ?? defaultTemplate?.id)!)}
            >
              <Eye /> Preview template
            </Button>
          </Panel>
          <div className="grid gap-3">
            <FormError message={generalError} />
            <Button type="submit" className="h-9" disabled={issue.isPending}>
              {issue.isPending ? 'Issuing…' : 'Issue certificate'}
            </Button>
            <p className="text-xs text-muted-foreground">
              Only fingerprints (hashes) are written to the blockchain. Names and other personal
              details stay private.
            </p>
          </div>
        </div>
      </form>
    </>
  );
}
