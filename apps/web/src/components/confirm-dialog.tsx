import { useState, type ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Field } from './form';

/**
 * Confirmation for destructive or irreversible actions. When `reason` is configured the
 * user must enter a justification (validated locally, then sent to the API).
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  destructive = false,
  pending = false,
  reason,
  onConfirm,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  pending?: boolean;
  reason?: { label: string; placeholder?: string; minLength: number; maxLength: number };
  onConfirm: (reason: string) => void;
  children?: ReactNode;
}) {
  const [text, setText] = useState('');
  const [touched, setTouched] = useState(false);
  const trimmed = text.trim();
  const reasonError =
    reason && trimmed.length < reason.minLength
      ? `Enter at least ${reason.minLength} characters`
      : reason && trimmed.length > reason.maxLength
        ? `Keep it under ${reason.maxLength} characters`
        : undefined;

  function change(next: boolean) {
    if (!next) {
      setText('');
      setTouched(false);
    }
    onOpenChange(next);
  }

  return (
    <AlertDialog open={open} onOpenChange={change}>
      <AlertDialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            if (reasonError) return;
            onConfirm(trimmed);
          }}
          className="grid gap-4"
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription>{description}</AlertDialogDescription>
          </AlertDialogHeader>
          {children}
          {reason && (
            <Field label={reason.label} error={touched ? reasonError : undefined}>
              <Textarea
                value={text}
                placeholder={reason.placeholder}
                maxLength={reason.maxLength + 50}
                rows={3}
                onChange={(e) => setText(e.target.value)}
                onBlur={() => setTouched(true)}
              />
            </Field>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={pending}>
              Cancel
            </AlertDialogCancel>
            <Button
              type="submit"
              variant={destructive ? 'destructive' : 'default'}
              disabled={pending}
            >
              {pending ? 'Working…' : confirmLabel}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
