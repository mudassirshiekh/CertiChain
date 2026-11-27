import { CSV_COLUMNS, CSV_MAX_BYTES, CSV_MAX_ROWS, CSV_REQUIRED_COLUMNS } from '@certichain/shared';
import { ArrowLeft, Download, FileSpreadsheet, Upload, X } from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Field, FormError } from '@/components/form';
import { PageHeader, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Forbidden } from '@/features/auth/guards';
import { useAuth } from '@/features/auth/auth';
import { errorMessage, isApiError } from '@/lib/api';
import { downloadFile } from '@/lib/download';
import { formatNumber } from '@/lib/format';
import type { BatchValidation, RowError } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useTemplates } from '../templates/api';
import { useValidateBatch } from './api';
import { ConfirmBatchPanel, PreviewTable, RowErrorsTable } from './BatchReview';

export function NewBatchPage() {
  const { isApproved } = useAuth();
  const navigate = useNavigate();
  const templates = useTemplates();
  const validate = useValidateBatch();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState<string>('');
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<BatchValidation | null>(null);

  if (!isApproved)
    return (
      <Forbidden message="Bulk issuance is available once CertiChain approves your institution." />
    );

  function pick(f: File | undefined | null) {
    setResult(null);
    validate.reset();
    if (!f) return;
    if (!/\.csv$/i.test(f.name)) return setFileError('Choose a .csv file.');
    if (f.size > CSV_MAX_BYTES) return setFileError('The file is larger than 2 MB.');
    setFileError(null);
    setFile(f);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    pick(e.dataTransfer.files[0]);
  }

  function run() {
    if (!file) return setFileError('Choose a CSV file to upload.');
    validate.mutate({ file, templateId: templateId || undefined }, { onSuccess: setResult });
  }

  const noValidRows: RowError[] =
    isApiError(validate.error) && validate.error.code === 'NO_VALID_ROWS'
      ? ((validate.error.details as { errors?: RowError[] } | undefined)?.errors ?? [])
      : [];
  const defaultTemplate = templates.data?.find((t) => t.isDefault);

  return (
    <>
      <PageHeader
        eyebrow={
          <Link to="/batches" className="inline-flex items-center gap-1 hover:text-foreground">
            <ArrowLeft className="size-3.5" /> Bulk issuance
          </Link>
        }
        title="Issue certificates from a CSV"
        description={`Up to ${formatNumber(CSV_MAX_ROWS)} rows per file. Every row is checked before anything is issued.`}
        actions={
          <Button
            variant="outline"
            onClick={() =>
              downloadFile('/api/batches/template.csv', 'certichain-bulk-template.csv').catch((e) =>
                toast.error(errorMessage(e)),
              )
            }
          >
            <Download /> CSV template
          </Button>
        }
      />

      {!result ? (
        <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
          <Panel title="Upload file">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={cn(
                'flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-10 text-center transition-colors',
                dragging ? 'border-teal bg-teal-soft/50' : 'bg-muted/30',
                fileError && 'border-destructive',
              )}
            >
              {file ? (
                <div className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2">
                  <FileSpreadsheet className="size-5 text-teal" aria-hidden />
                  <div className="text-left">
                    <p className="text-sm font-medium">{file.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatNumber(Math.ceil(file.size / 1024))} KB
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Remove file"
                    onClick={() => {
                      pick(null);
                      setFile(null);
                    }}
                  >
                    <X />
                  </Button>
                </div>
              ) : (
                <>
                  <Upload className="mb-3 size-6 text-muted-foreground" aria-hidden />
                  <p className="text-sm font-medium">Drag a CSV file here</p>
                  <p className="mt-1 text-xs text-muted-foreground">or</p>
                </>
              )}
              <input
                ref={inputRef}
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                aria-label="Choose CSV file"
                onChange={(e) => {
                  pick(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => inputRef.current?.click()}
              >
                {file ? 'Choose another file' : 'Choose file'}
              </Button>
            </div>
            {fileError && (
              <p role="alert" className="mt-2 text-xs text-destructive">
                {fileError}
              </p>
            )}
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field
                label="Template"
                hint={defaultTemplate ? `Default: ${defaultTemplate.name}` : undefined}
              >
                <Select
                  value={templateId || defaultTemplate?.id || ''}
                  onValueChange={setTemplateId}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Choose a template" />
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
            </div>
            <div className="mt-5 grid gap-3">
              <FormError
                message={
                  validate.isError && !noValidRows.length ? errorMessage(validate.error) : null
                }
              />
              <div className="flex justify-end">
                <Button onClick={run} disabled={validate.isPending}>
                  {validate.isPending ? 'Checking rows…' : 'Validate file'}
                </Button>
              </div>
            </div>
          </Panel>
          <Panel title="File format">
            <p className="text-sm text-muted-foreground">
              The first row must contain these column names:
            </p>
            <ul className="mt-3 grid gap-1.5">
              {CSV_COLUMNS.map((c) => (
                <li key={c} className="flex items-center justify-between gap-2 text-xs">
                  <code className="font-mono">{c}</code>
                  <span className="text-muted-foreground">
                    {(CSV_REQUIRED_COLUMNS as readonly string[]).includes(c)
                      ? 'required'
                      : 'optional'}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-xs text-muted-foreground">
              Dates use the format YYYY-MM-DD. Save the file as UTF-8 CSV.
            </p>
          </Panel>
          {noValidRows.length > 0 && (
            <div className="lg:col-span-2">
              <FormError message="None of the rows in this file can be issued. Fix the problems below and upload again." />
              <div className="mt-4">
                <RowErrorsTable errors={noValidRows} />
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="grid gap-6">
          <ConfirmBatchPanel
            batch={result.batch}
            warnings={result.warnings}
            onConfirmed={() => {
              toast.success('Certificates created', {
                description: 'PDFs and blockchain anchoring continue in the background.',
              });
              navigate(`/batches/${result.batch.id}`);
            }}
          />
          <RowErrorsTable errors={result.errors} />
          <PreviewTable rows={result.preview} validRows={result.batch.validRows} />
          <div>
            <Button
              variant="ghost"
              onClick={() => {
                setResult(null);
                setFile(null);
              }}
            >
              <ArrowLeft /> Upload a different file
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
