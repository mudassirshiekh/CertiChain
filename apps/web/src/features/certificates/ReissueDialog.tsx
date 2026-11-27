import { reissueCertificateSchema } from '@certichain/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Field, FormError } from '@/components/form';
import { applyApiErrors } from '@/lib/formErrors';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage, isApiError } from '@/lib/api';
import { todayIso } from '@/lib/format';
import type { Certificate } from '@/lib/types';
import { useTemplates } from '../templates/api';
import { useReissueCertificate } from './api';

type Input = z.input<typeof reissueCertificateSchema>;
type Output = z.output<typeof reissueCertificateSchema>;

/**
 * Reissue = revoke the original + issue a corrected copy linked to it. Only fields that
 * actually changed are sent; everything else is copied from the original by the API.
 */
export function ReissueDialog({
  certificate: c,
  open,
  onOpenChange,
}: {
  certificate: Certificate;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const templates = useTemplates();
  const reissue = useReissueCertificate(c.id);
  const defaults: Input = {
    reason: '',
    recipientName: c.recipientName,
    title: c.title,
    description: c.description ?? '',
    grade: c.grade ?? '',
    issueDate: c.issueDate,
    expiryDate: c.expiryDate ?? '',
    templateId: c.template.id,
  };
  const form = useForm<Input, unknown, Output>({
    resolver: zodResolver(reissueCertificateSchema),
    defaultValues: defaults,
  });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit((v) => {
    const changes: Output = { reason: v.reason };
    if (v.recipientName !== c.recipientName) changes.recipientName = v.recipientName;
    if (v.title !== c.title) changes.title = v.title;
    if ((v.description ?? null) !== c.description) changes.description = v.description ?? null;
    if ((v.grade ?? null) !== c.grade) changes.grade = v.grade ?? null;
    if (v.issueDate !== c.issueDate) changes.issueDate = v.issueDate;
    if ((v.expiryDate ?? null) !== c.expiryDate) changes.expiryDate = v.expiryDate ?? null;
    if (v.templateId !== c.template.id) changes.templateId = v.templateId;

    reissue.mutate(changes, {
      onSuccess: (next) => {
        toast.success(`Reissued as ${next.code}`, { description: `${c.code} has been revoked.` });
        onOpenChange(false);
        navigate(`/certificates/${next.id}`);
      },
      onError: (err) => applyApiErrors(err, form.setError),
    });
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) form.reset(defaults);
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Reissue certificate</DialogTitle>
          <DialogDescription>
            {c.status === 'REVOKED'
              ? 'A corrected certificate with a new ID will be issued and linked to this one.'
              : `${c.code} will be revoked and replaced by a corrected certificate with a new ID. This cannot be undone.`}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="grid gap-4">
          <Field
            label="Reason for reissuing"
            error={errors.reason?.message}
            hint="Recorded in the audit log."
          >
            <Textarea
              rows={2}
              {...form.register('reason')}
              placeholder="e.g. Name spelling corrected at the recipient’s request"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Recipient name" error={errors.recipientName?.message}>
              <Input {...form.register('recipientName')} />
            </Field>
            <Field label="Grade" optional error={errors.grade?.message}>
              <Input {...form.register('grade')} />
            </Field>
          </div>
          <Field label="Title" error={errors.title?.message}>
            <Input {...form.register('title')} />
          </Field>
          <Field label="Description" optional error={errors.description?.message}>
            <Textarea rows={2} {...form.register('description')} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Issue date" error={errors.issueDate?.message}>
              <Input type="date" max={todayIso()} {...form.register('issueDate')} />
            </Field>
            <Field label="Expiry date" optional error={errors.expiryDate?.message}>
              <Input type="date" {...form.register('expiryDate')} />
            </Field>
            <Controller
              control={form.control}
              name="templateId"
              render={({ field }) => (
                <Field label="Template">
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(templates.data ?? [{ id: c.template.id, name: c.template.name }]).map(
                        (t) => (
                          <SelectItem key={t.id} value={t.id}>
                            {t.name}
                          </SelectItem>
                        ),
                      )}
                    </SelectContent>
                  </Select>
                </Field>
              )}
            />
          </div>
          <FormError
            message={
              reissue.isError && !(isApiError(reissue.error) && reissue.error.fieldIssues.length)
                ? errorMessage(reissue.error)
                : null
            }
          />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={reissue.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={reissue.isPending}>
              {reissue.isPending ? 'Reissuing…' : 'Revoke and reissue'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
