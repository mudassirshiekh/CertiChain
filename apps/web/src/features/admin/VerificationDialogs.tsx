import {
  VERIFICATION_METHODS,
  emailSchema,
  institutionNameSchema,
  verificationEvidenceSchema,
  websiteSchema,
  type VerificationEvidence,
  type VerificationMethod,
} from '@certichain/shared';
import { ShieldAlert } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Field, FormError } from '@/components/form';
import { DetailItem } from '@/components/page';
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
import { useLogout } from '@/features/auth/auth';
import { errorMessage, isApiError } from '@/lib/api';
import type { AdminInstitution } from '@/lib/types';
import { useChangeInstitutionStatus, useChangeVerifiedIdentity } from './api';

const METHOD_LABELS: Record<VerificationMethod, string> = {
  OFFICIAL_DOMAIN_EMAIL: 'Email from the official domain',
  ACCREDITATION_REGISTER: 'Accreditation or government register',
  REGISTRATION_DOCUMENT: 'Registration document',
  PHONE_CALLBACK: 'Call back on a published number',
  OTHER: 'Other (explain below)',
};

interface EvidenceDraft {
  method: VerificationMethod | '';
  note: string;
  reference: string;
}
type EvidenceErrors = Partial<Record<keyof EvidenceDraft, string>>;

const emptyEvidence: EvidenceDraft = { method: '', note: '', reference: '' };

function readEvidence(draft: EvidenceDraft) {
  const parsed = verificationEvidenceSchema.safeParse({
    method: draft.method || undefined,
    note: draft.note,
    ...(draft.reference.trim() && { reference: draft.reference }),
  });
  if (parsed.success) return { evidence: parsed.data as VerificationEvidence, errors: {} };
  const errors: EvidenceErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0] as keyof EvidenceDraft;
    errors[key] ??=
      key === 'method'
        ? 'Choose how you verified the institution'
        : key === 'note'
          ? 'Describe what you checked (20 to 1000 characters)'
          : 'Keep the reference under 300 characters';
  }
  return { evidence: null, errors };
}

function EvidenceFields({
  value,
  onChange,
  errors,
}: {
  value: EvidenceDraft;
  onChange: (next: EvidenceDraft) => void;
  errors: EvidenceErrors;
}) {
  return (
    <>
      <Field label="Verification method" error={errors.method}>
        <Select
          value={value.method}
          onValueChange={(method) => onChange({ ...value, method: method as VerificationMethod })}
        >
          <SelectTrigger className="w-full" aria-label="Verification method">
            <SelectValue placeholder="Choose a method" />
          </SelectTrigger>
          <SelectContent>
            {VERIFICATION_METHODS.map((m) => (
              <SelectItem key={m} value={m}>
                {METHOD_LABELS[m]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field
        label="What you checked"
        error={errors.note}
        hint="Visible to platform administrators only."
      >
        <Textarea
          rows={3}
          value={value.note}
          onChange={(e) => onChange({ ...value, note: e.target.value })}
        />
      </Field>
      <Field label="Reference" optional error={errors.reference}>
        <Input
          placeholder="Register entry, ticket or document number"
          value={value.reference}
          onChange={(e) => onChange({ ...value, reference: e.target.value })}
        />
      </Field>
    </>
  );
}

/** A failed decision, with the way forward when the API wants a fresh sign-in. */
function DecisionError({ error }: { error: unknown }) {
  const logout = useLogout();
  const navigate = useNavigate();
  if (!error) return null;
  if (!(isApiError(error) && error.code === 'RECENT_AUTH_REQUIRED')) {
    return <FormError message={errorMessage(error)} />;
  }
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber/30 bg-amber-soft px-3 py-2.5 text-sm"
    >
      <span className="flex items-center gap-2">
        <ShieldAlert className="size-4 shrink-0" aria-hidden />
        For your security, sign in again before deciding on an institution.
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={logout.isPending}
        onClick={() =>
          logout.mutate(undefined, {
            onSettled: () => navigate('/login?next=%2Fadmin%2Finstitutions', { replace: true }),
          })
        }
      >
        Sign in again
      </Button>
    </div>
  );
}

function Shell({
  title,
  description,
  confirmLabel,
  pending,
  disabled,
  onClose,
  onSubmit,
  children,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  pending: boolean;
  disabled?: boolean;
  onClose: () => void;
  onSubmit: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form
          noValidate
          className="grid grid-cols-1 gap-4"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (!pending) onSubmit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {children}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || disabled}>
              {pending ? 'Working…' : confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Approval (or reinstatement) of a non-demo institution: review the identity, record the check. */
export function ApproveDialog({
  institution,
  onClose,
}: {
  institution: AdminInstitution;
  onClose: () => void;
}) {
  const change = useChangeInstitutionStatus();
  const [draft, setDraft] = useState(emptyEvidence);
  const [errors, setErrors] = useState<EvidenceErrors>({});
  const admin = institution.administrator;
  const unverified = !admin?.emailVerified;

  function submit() {
    const { evidence, errors } = readEvidence(draft);
    setErrors(errors);
    if (!evidence) return;
    change.mutate(
      {
        id: institution.id,
        input: {
          status: 'APPROVED',
          evidence,
          // The API refuses the approval if these changed after they were shown here
          reviewed: {
            name: institution.name,
            contactEmail: institution.contactEmail,
            website: institution.website,
          },
        },
      },
      {
        onSuccess: () => {
          toast.success(`${institution.name}: Approved`);
          onClose();
        },
      },
    );
  }

  return (
    <Shell
      title={`Approve ${institution.name}?`}
      description="Approval presents this institution as verified and locks its name, website and contact email."
      confirmLabel="Approve"
      pending={change.isPending}
      disabled={unverified}
      onClose={onClose}
      onSubmit={submit}
    >
      <dl className="grid grid-cols-1 gap-3 rounded-lg border bg-muted/40 p-3 sm:grid-cols-2">
        <DetailItem label="Name">{institution.name}</DetailItem>
        <DetailItem label="Contact email">
          <span className="break-all">{institution.contactEmail}</span>
        </DetailItem>
        <DetailItem label="Website">
          <span className="break-all">{institution.website ?? 'None'}</span>
        </DetailItem>
        <DetailItem label="Administrator">
          <span className="break-all">
            {admin ? `${admin.name} · ${admin.email}` : 'No active administrator'}
          </span>
        </DetailItem>
      </dl>
      {unverified && (
        <p
          role="alert"
          className="rounded-lg border border-amber/30 bg-amber-soft px-3 py-2 text-sm"
        >
          The administrator has not verified their email address yet, so this institution cannot be
          approved.
        </p>
      )}
      <EvidenceFields value={draft} onChange={setDraft} errors={errors} />
      <DecisionError error={change.error} />
    </Shell>
  );
}

/** The controlled change of a locked identity. */
export function IdentityDialog({
  institution,
  onClose,
}: {
  institution: AdminInstitution;
  onClose: () => void;
}) {
  const change = useChangeVerifiedIdentity();
  const [name, setName] = useState(institution.name);
  const [contactEmail, setContactEmail] = useState(institution.contactEmail);
  const [website, setWebsite] = useState(institution.website ?? '');
  const [draft, setDraft] = useState(emptyEvidence);
  const [errors, setErrors] = useState<EvidenceErrors>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const changes = {
    ...(name.trim() !== institution.name && { name }),
    ...(contactEmail.trim() !== institution.contactEmail && { contactEmail }),
    ...(website.trim() !== (institution.website ?? '') && { website: website.trim() || null }),
  };
  const unchanged = Object.keys(changes).length === 0;

  function submit() {
    const { evidence, errors } = readEvidence(draft);
    setErrors(errors);
    const checks = {
      name: institutionNameSchema.safeParse(name),
      contactEmail: emailSchema.safeParse(contactEmail),
      website: websiteSchema.safeParse(website),
    };
    const invalid = Object.entries(checks).flatMap(([field, r]) =>
      r.success ? [] : [[field, r.error.issues[0]!.message]],
    );
    setFieldErrors(Object.fromEntries(invalid));
    if (!evidence || invalid.length > 0) return;
    change.mutate(
      { id: institution.id, input: { ...changes, evidence } },
      {
        onSuccess: () => {
          toast.success('Verified identity updated');
          onClose();
        },
      },
    );
  }

  return (
    <Shell
      title="Change verified identity"
      description="Applies to certificates issued from now on and to the public pages. Existing PDFs and blockchain records do not change."
      confirmLabel="Apply change"
      pending={change.isPending}
      disabled={unchanged}
      onClose={onClose}
      onSubmit={submit}
    >
      <Field label="Name" error={fieldErrors.name}>
        <Input value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Contact email" error={fieldErrors.contactEmail}>
        <Input
          type="email"
          value={contactEmail}
          onChange={(e) => setContactEmail(e.target.value)}
        />
      </Field>
      <Field label="Website" optional error={fieldErrors.website}>
        <Input
          type="url"
          placeholder="https://"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
      </Field>
      <EvidenceFields value={draft} onChange={setDraft} errors={errors} />
      <DecisionError error={change.error} />
    </Shell>
  );
}
