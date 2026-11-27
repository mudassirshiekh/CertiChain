import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FormError } from '@/components/form';
import { Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { errorMessage } from '@/lib/api';
import { formatDate, formatDateTime, pluralize } from '@/lib/format';
import type { Batch, RowError, StagedRow } from '@/lib/types';
import { useConfirmBatch } from './api';

export function RowErrorsTable({ errors }: { errors: RowError[] }) {
  if (errors.length === 0) return null;
  return (
    <Panel
      title={`${pluralize(new Set(errors.map((e) => e.row)).size, 'row')} with problems`}
      description="These rows will not be issued. Fix them in your spreadsheet and upload again, or skip them."
      bodyClassName="p-0"
    >
      <div className="max-h-80 overflow-auto">
        <Table>
          <TableHeader className="sticky top-0 bg-card">
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-20 pl-5">Row</TableHead>
              <TableHead className="w-40">Column</TableHead>
              <TableHead className="pr-5">Problem</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {errors.map((e, i) => (
              <TableRow key={`${e.row}-${e.field}-${i}`}>
                <TableCell className="pl-5 tabular">{e.row}</TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {e.field || '—'}
                </TableCell>
                <TableCell className="pr-5 whitespace-normal">{e.message}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Panel>
  );
}

export function PreviewTable({ rows, validRows }: { rows: StagedRow[]; validRows: number }) {
  if (rows.length === 0) return null;
  return (
    <Panel
      title="Ready to issue"
      description={
        rows.length < validRows
          ? `Showing the first ${rows.length} of ${pluralize(validRows, 'valid row')}.`
          : undefined
      }
      bodyClassName="p-0"
    >
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-16 pl-5">Row</TableHead>
              <TableHead>Recipient</TableHead>
              <TableHead className="hidden md:table-cell">Title</TableHead>
              <TableHead className="hidden sm:table-cell">Issued</TableHead>
              <TableHead className="hidden pr-5 lg:table-cell">Expires</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.row}>
                <TableCell className="pl-5 text-muted-foreground tabular">{r.row}</TableCell>
                <TableCell>
                  <span className="block font-medium">{r.recipientName}</span>
                  <span className="block text-xs text-muted-foreground">{r.email}</span>
                </TableCell>
                <TableCell className="hidden max-w-xs truncate md:table-cell">{r.title}</TableCell>
                <TableCell className="hidden tabular sm:table-cell">
                  {formatDate(r.issueDate)}
                </TableCell>
                <TableCell className="hidden pr-5 tabular lg:table-cell">
                  {formatDate(r.expiryDate)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Panel>
  );
}

/** Explicit, two-step confirmation for a validated batch, with a skip-invalid safeguard. */
export function ConfirmBatchPanel({
  batch,
  warnings = [],
  onConfirmed,
}: {
  batch: Batch;
  warnings?: string[];
  onConfirmed?: () => void;
}) {
  const confirm = useConfirmBatch(batch.id);
  const [skipInvalid, setSkipInvalid] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const hasErrors = batch.invalidCount > 0;
  const canConfirm = !hasErrors || skipInvalid;

  return (
    <Panel title="Confirm issuance">
      <div className="grid gap-4">
        <div className="flex items-start gap-3 text-sm">
          {hasErrors ? (
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber" aria-hidden />
          ) : (
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-teal" aria-hidden />
          )}
          <p>
            <strong className="font-medium">{pluralize(batch.validRows, 'certificate')}</strong> can
            be issued from <span className="font-mono text-xs">{batch.fileName}</span> using the{' '}
            <strong className="font-medium">{batch.template.name}</strong> template.
            {hasErrors && (
              <> {pluralize(batch.invalidCount, 'row')} with problems will not be issued.</>
            )}
          </p>
        </div>
        {warnings.map((w) => (
          <p key={w} className="flex items-start gap-3 text-sm text-muted-foreground">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden /> {w}
          </p>
        ))}
        {batch.confirmBy && (
          <p className="text-xs text-muted-foreground">
            This validation expires {formatDateTime(batch.confirmBy)}.
          </p>
        )}
        {hasErrors && (
          <label className="flex items-start gap-3 rounded-lg border bg-amber-soft/60 px-3 py-3 text-sm">
            <Checkbox
              checked={skipInvalid}
              onCheckedChange={(v) => setSkipInvalid(v === true)}
              className="mt-0.5"
            />
            <span>
              Skip the {pluralize(batch.invalidCount, 'invalid row')} and issue only the{' '}
              {pluralize(batch.validRows, 'valid row')}.
            </span>
          </label>
        )}
        <FormError message={confirm.isError ? errorMessage(confirm.error) : null} />
        <div className="flex justify-end">
          <Button disabled={!canConfirm || confirm.isPending} onClick={() => setDialogOpen(true)}>
            Issue {pluralize(batch.validRows, 'certificate')}
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        title={`Issue ${pluralize(batch.validRows, 'certificate')}?`}
        description="Certificates are created immediately, then their PDFs are generated and anchored on the blockchain in the background. Individual certificates can be revoked later, but this batch cannot be undone."
        confirmLabel="Issue certificates"
        pending={confirm.isPending}
        onConfirm={() =>
          confirm.mutate(skipInvalid, {
            onSuccess: () => {
              setDialogOpen(false);
              onConfirmed?.();
            },
            onError: () => setDialogOpen(false),
          })
        }
      />
    </Panel>
  );
}
