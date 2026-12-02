import { createTemplateSchema, TEMPLATE_LAYOUTS, type TemplateLayout } from '@certichain/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Copy,
  Eye,
  LayoutTemplate,
  MoreHorizontal,
  Pencil,
  Plus,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Field, FormError } from '@/components/form';
import { applyApiErrors } from '@/lib/formErrors';
import { EmptyState, ErrorState, PageHeader } from '@/components/page';
import { Pill } from '@/components/status';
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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/features/auth/auth';
import { errorMessage, isApiError } from '@/lib/api';
import type { Template } from '@/lib/types';
import { cn } from '@/lib/utils';
import { openTemplatePreview } from './preview';
import { CustomThumb } from '@/features/designer/CustomThumb';
import { NewDesignDialog } from '@/features/designer/NewDesignDialog';
import { useDeleteTemplate, useDuplicateTemplate, useSaveTemplate, useTemplates } from './api';

type Input = z.input<typeof createTemplateSchema>;
type Output = z.output<typeof createTemplateSchema>;

const LAYOUT_LABELS: Record<TemplateLayout, string> = {
  CLASSIC: 'Classic',
  MODERN: 'Modern',
  MINIMAL: 'Minimal',
  CUSTOM: 'Custom design',
};

/** Small schematic of the layout in the template's colours. */
function Thumbnail({
  layout,
  primary,
  accent,
}: {
  layout: TemplateLayout;
  primary: string;
  accent: string;
}) {
  return (
    <div className="relative aspect-[1.414] overflow-hidden rounded-lg border bg-white" aria-hidden>
      {layout === 'CLASSIC' && (
        <div
          className="absolute inset-[6%] flex flex-col items-center justify-center gap-[7%] border-2"
          style={{ borderColor: primary }}
        >
          <div className="h-[4%] w-1/3 rounded-full" style={{ background: accent }} />
          <div className="h-[10%] w-1/2 rounded-sm" style={{ background: primary }} />
          <div className="h-[4%] w-2/5 rounded-full bg-muted" />
        </div>
      )}
      {layout === 'MODERN' && (
        <>
          <div className="absolute inset-y-0 left-0 w-[6%]" style={{ background: primary }} />
          <div className="absolute inset-y-0 left-[6%] w-[1.2%]" style={{ background: accent }} />
          <div className="absolute top-[30%] left-[16%] flex w-3/5 flex-col gap-[0.6rem]">
            <div className="h-[0.7rem] w-4/5 rounded-sm" style={{ background: primary }} />
            <div className="h-1.5 w-1/2 rounded-full bg-muted" />
          </div>
        </>
      )}
      {layout === 'MINIMAL' && (
        <div className="absolute top-[14%] left-[10%] flex w-3/5 flex-col gap-[0.55rem]">
          <div className="h-0.5 w-6" style={{ background: accent }} />
          <div
            className="mt-3 h-[0.6rem] w-4/5 rounded-sm"
            style={{ background: primary, opacity: 0.85 }}
          />
          <div className="h-1.5 w-1/2 rounded-full bg-muted" />
        </div>
      )}
    </div>
  );
}

function ColorField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
}) {
  return (
    <Field label={label} error={error}>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`${label} picker`}
          value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'}
          onChange={(e) => onChange(e.target.value)}
          className="size-8 shrink-0 cursor-pointer rounded-md border bg-transparent p-0.5"
        />
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="font-mono"
          maxLength={7}
        />
      </div>
    </Field>
  );
}

function TemplateDialog({
  open,
  onOpenChange,
  template,
  copyFrom,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  template: Template | null;
  copyFrom: Template | null;
}) {
  const save = useSaveTemplate();
  const source = template ?? copyFrom;
  const defaults: Input = {
    name: template?.name ?? (copyFrom ? `${copyFrom.name} (custom)` : ''),
    layout: source?.layout ?? 'MODERN',
    config: {
      primaryColor: source?.config.primaryColor ?? '#0f1b3d',
      accentColor: source?.config.accentColor ?? '#0d9488',
      heading: source?.config.heading ?? '',
      signatories: source?.config.signatories ?? [],
    },
    isDefault: template?.isDefault ?? false,
  };
  const form = useForm<Input, unknown, Output>({
    resolver: zodResolver(createTemplateSchema),
    values: defaults,
  });
  const signatories = useFieldArray({ control: form.control, name: 'config.signatories' });
  const { errors } = form.formState;

  function submit(values: Output) {
    const config = { ...values.config, heading: values.config.heading || undefined };
    const input = template
      ? {
          name: values.name,
          layout: values.layout,
          config,
          ...(values.isDefault && !template.isDefault ? { isDefault: true as const } : {}),
        }
      : { ...values, config };
    save.mutate(
      { id: template?.id, input },
      {
        onSuccess: () => {
          toast.success(template ? 'Template saved' : 'Template created');
          onOpenChange(false);
        },
        onError: (err) => applyApiErrors(err, form.setError),
      },
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) save.reset();
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{template ? 'Edit template' : 'New template'}</DialogTitle>
          <DialogDescription>
            Changes only affect certificates issued afterwards. Issued PDFs never change.
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={form.handleSubmit(submit)} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-[1fr_160px]">
            <Field label="Name" error={errors.name?.message}>
              <Input {...form.register('name')} />
            </Field>
            <Controller
              control={form.control}
              name="layout"
              render={({ field }) => (
                <Field label="Layout">
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TEMPLATE_LAYOUTS.filter((l) => l !== 'CUSTOM').map((l) => (
                        <SelectItem key={l} value={l}>
                          {LAYOUT_LABELS[l]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Controller
              control={form.control}
              name="config.primaryColor"
              render={({ field }) => (
                <ColorField
                  label="Primary colour"
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  error={errors.config?.primaryColor?.message}
                />
              )}
            />
            <Controller
              control={form.control}
              name="config.accentColor"
              render={({ field }) => (
                <ColorField
                  label="Accent colour"
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  error={errors.config?.accentColor?.message}
                />
              )}
            />
          </div>
          <Field
            label="Heading"
            optional
            hint="Defaults to “Certificate of Achievement”."
            error={errors.config?.heading?.message}
          >
            <Input {...form.register('config.heading')} placeholder="Certificate of Achievement" />
          </Field>

          <div className="grid gap-2">
            <div className="flex items-center justify-between">
              <Label className="text-[13px]">Signatories</Label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={signatories.fields.length >= 3}
                onClick={() => signatories.append({ name: '', title: '' })}
              >
                <Plus /> Add
              </Button>
            </div>
            {signatories.fields.length === 0 && (
              <p className="text-xs text-muted-foreground">No signature lines. Add up to three.</p>
            )}
            {signatories.fields.map((f, i) => (
              <div key={f.id} className="grid grid-cols-[1fr_1fr_auto] items-start gap-2">
                <Input
                  aria-label={`Signatory ${i + 1} name`}
                  placeholder="Name"
                  {...form.register(`config.signatories.${i}.name`)}
                  aria-invalid={!!errors.config?.signatories?.[i]?.name}
                />
                <Input
                  aria-label={`Signatory ${i + 1} title`}
                  placeholder="Title"
                  {...form.register(`config.signatories.${i}.title`)}
                  aria-invalid={!!errors.config?.signatories?.[i]?.title}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove signatory ${i + 1}`}
                  onClick={() => signatories.remove(i)}
                >
                  <X />
                </Button>
              </div>
            ))}
            {errors.config?.signatories && (
              <p role="alert" className="text-xs text-destructive">
                Each signatory needs a name and title (2–80 characters).
              </p>
            )}
          </div>

          <Controller
            control={form.control}
            name="isDefault"
            render={({ field }) => (
              <label className="flex items-center justify-between gap-4 rounded-lg border px-3 py-2.5">
                <span>
                  <span className="block text-sm font-medium">Use as default</span>
                  <span className="block text-xs text-muted-foreground">
                    Pre-selected when issuing certificates.
                  </span>
                </span>
                <Switch
                  checked={!!field.value}
                  onCheckedChange={field.onChange}
                  disabled={template?.isDefault}
                />
              </label>
            )}
          />
          <FormError
            message={
              save.isError && !(isApiError(save.error) && save.error.fieldIssues.length)
                ? errorMessage(save.error)
                : null
            }
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? 'Saving…' : template ? 'Save template' : 'Create template'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function TemplatesPage() {
  const { isAdmin } = useAuth();
  const query = useTemplates();
  const save = useSaveTemplate();
  const remove = useDeleteTemplate();
  const duplicateMut = useDuplicateTemplate();
  const [starters, setStarters] = useState(false);
  const navigate = useNavigate();
  /** A built-in designer template: copy it, then open the copy in the designer */
  const customizeCopy = (t: Template) =>
    duplicateMut.mutate(t.id, {
      onSuccess: (copy) => void navigate(`/templates/${copy.id}/design`),
      onError: (e) => toast.error(errorMessage(e)),
    });
  const duplicate = (t: Template) =>
    duplicateMut.mutate(t.id, {
      onSuccess: () => toast.success(`Duplicated “${t.name}”`),
      onError: (e) => toast.error(errorMessage(e)),
    });
  const [dialog, setDialog] = useState<{
    template: Template | null;
    copyFrom: Template | null;
  } | null>(null);
  const [deleting, setDeleting] = useState<Template | null>(null);

  const setDefault = (t: Template) =>
    save.mutate(
      { id: t.id, input: { isDefault: true } },
      {
        onSuccess: () => toast.success(`${t.name} is now the default`),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  return (
    <>
      <PageHeader
        title="Templates"
        description="Certificate designs. Built-in templates are read-only; use “Customize a copy” to edit one, or create your own."
        actions={
          isAdmin && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setStarters(true)}>
                <Plus /> Custom design
              </Button>
              <Button onClick={() => setDialog({ template: null, copyFrom: null })}>
                <Plus /> New template
              </Button>
            </div>
          )
        }
      />
      {query.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-64 rounded-xl" />
          ))}
        </div>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : !query.data?.length ? (
        <EmptyState icon={LayoutTemplate} title="No templates available" />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {query.data.map((t) => (
            <li
              key={t.id}
              className={cn(
                'flex flex-col rounded-xl border bg-card p-3 shadow-[0_1px_2px_rgb(15_27_61/0.04)]',
                t.isDefault && 'ring-1 ring-teal/40',
              )}
            >
              {t.layout === 'CUSTOM' ? (
                <CustomThumb design={t.design} />
              ) : (
                <Thumbnail
                  layout={t.layout}
                  primary={t.config.primaryColor}
                  accent={t.config.accentColor}
                />
              )}
              <div className="flex items-start justify-between gap-2 px-1 pt-3">
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-medium">{t.name}</h2>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <Pill dot={false}>{LAYOUT_LABELS[t.layout]}</Pill>
                    {t.isSystem && (
                      <Pill dot={false} tone="navy">
                        Built-in
                      </Pill>
                    )}
                    {t.isDefault && (
                      <Pill dot={false} tone="teal">
                        <Star className="size-3" /> Default
                      </Pill>
                    )}
                  </div>
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label={`Actions for ${t.name}`}>
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => void openTemplatePreview(t.id)}>
                      <Eye /> Preview PDF
                    </DropdownMenuItem>
                    {isAdmin && (
                      <>
                        {t.isSystem ? (
                          <DropdownMenuItem
                            onSelect={() =>
                              t.layout === 'CUSTOM'
                                ? customizeCopy(t)
                                : setDialog({ template: null, copyFrom: t })
                            }
                          >
                            <Copy /> Customize a copy
                          </DropdownMenuItem>
                        ) : (
                          <>
                            {t.layout === 'CUSTOM' ? (
                              <DropdownMenuItem asChild>
                                <Link to={`/templates/${t.id}/design`}>
                                  <Pencil /> Open designer
                                </Link>
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem
                                onSelect={() => setDialog({ template: t, copyFrom: null })}
                              >
                                <Pencil /> Edit
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem onSelect={() => duplicate(t)}>
                              <Copy /> Duplicate
                            </DropdownMenuItem>
                            {!t.isDefault && (
                              <DropdownMenuItem onSelect={() => setDefault(t)}>
                                <Star /> Set as default
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(t)}>
                              <Trash2 /> Delete
                            </DropdownMenuItem>
                          </>
                        )}
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              {t.config.signatories.length > 0 && (
                <p className="truncate px-1 pt-2 text-xs text-muted-foreground">
                  Signed by {t.config.signatories.map((s) => s.name).join(', ')}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      <NewDesignDialog open={starters} onOpenChange={setStarters} />
      {dialog && (
        <TemplateDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          template={dialog.template}
          copyFrom={dialog.copyFrom}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete “${deleting?.name}”?`}
        description="Templates that have already been used to issue certificates cannot be deleted."
        confirmLabel="Delete template"
        destructive
        pending={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => {
              toast.success('Template deleted');
              setDeleting(null);
            },
            onError: (e) => {
              toast.error(errorMessage(e));
              setDeleting(null);
            },
          })
        }
      />
    </>
  );
}
