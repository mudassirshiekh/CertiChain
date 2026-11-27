import type { AuditLog } from '@/lib/types';

const LABELS: Record<string, string> = {
  AUTH_LOGIN_SUCCEEDED: 'Signed in',
  AUTH_LOGIN_FAILED: 'Failed sign-in attempt',
  AUTH_ACCOUNT_LOCKED: 'Account locked after failed sign-ins',
  AUTH_LOGOUT: 'Signed out',
  AUTH_PASSWORD_CHANGED: 'Changed password',
  INSTITUTION_REGISTERED: 'Registered the institution',
  INSTITUTION_UPDATED: 'Updated institution details',
  INSTITUTION_STATUS_CHANGED: 'Changed institution status',
  USER_INVITED: 'Invited a team member',
  USER_UPDATED: 'Updated a team member',
  INVITATION_ACCEPTED: 'Accepted an invitation',
  INVITATION_REVOKED: 'Revoked an invitation',
  RECIPIENT_CREATED: 'Added a recipient',
  RECIPIENT_UPDATED: 'Updated a recipient',
  RECIPIENT_DELETED: 'Deleted a recipient',
  TEMPLATE_CREATED: 'Created a template',
  TEMPLATE_UPDATED: 'Updated a template',
  TEMPLATE_DELETED: 'Deleted a template',
  CERTIFICATE_ISSUED: 'Issued a certificate',
  CERTIFICATE_REVOKED: 'Revoked a certificate',
  CERTIFICATE_REISSUED: 'Reissued a certificate',
  CERTIFICATE_ANCHORED: 'Anchored on the blockchain',
  CERTIFICATE_ANCHOR_FAILED: 'Blockchain anchoring failed',
  CERTIFICATE_ANCHOR_RETRIED: 'Retried blockchain anchoring',
  CERTIFICATE_REVOCATION_ANCHORED: 'Revocation recorded on the blockchain',
  BATCH_VALIDATED: 'Validated a CSV upload',
  BATCH_CONFIRMED: 'Confirmed a bulk issuance',
};

export const actionLabel = (action: string) => LABELS[action] ?? action;
export const AUDIT_ACTION_LABELS = LABELS;

/** Short, human detail for an audit entry (never shows secrets; the API never stores them). */
export function describeAudit(log: AuditLog): string | null {
  const m = log.metadata ?? {};
  const s = (k: string) => (typeof m[k] === 'string' ? (m[k] as string) : null);
  const n = (k: string) => (typeof m[k] === 'number' ? (m[k] as number) : null);
  switch (log.action) {
    case 'CERTIFICATE_ISSUED':
    case 'CERTIFICATE_ANCHOR_RETRIED':
    case 'CERTIFICATE_REVOCATION_ANCHORED':
      return s('code');
    case 'CERTIFICATE_REVOKED':
      return [s('code'), s('reason')].filter(Boolean).join(' · ') || null;
    case 'CERTIFICATE_REISSUED':
      return s('replaces') ? `${s('replaces')} → ${s('code')}` : s('code');
    case 'CERTIFICATE_ANCHORED':
    case 'CERTIFICATE_ANCHOR_FAILED':
      return n('count') && n('count')! > 1
        ? `${n('count')} certificates`
        : Array.isArray(m.codes)
          ? String(m.codes[0])
          : s('code');
    case 'BATCH_CONFIRMED':
      return n('certificates') !== null ? `${n('certificates')} certificates` : null;
    case 'BATCH_VALIDATED':
      return n('totalRows') !== null
        ? `${n('totalRows')} rows, ${n('invalidRows') ?? 0} with problems`
        : null;
    case 'USER_INVITED':
      return (
        [s('email'), s('role')?.toLowerCase().replace('_', ' ')].filter(Boolean).join(' · ') || null
      );
    case 'INSTITUTION_STATUS_CHANGED':
      return s('to')
        ? `${s('from')?.toLowerCase()} → ${s('to')?.toLowerCase()}${s('reason') ? ` · ${s('reason')}` : ''}`
        : null;
    case 'AUTH_LOGIN_FAILED':
      return s('reason') === 'UNKNOWN_EMAIL' ? 'Unknown email' : 'Wrong password';
    default:
      return null;
  }
}
