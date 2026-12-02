import { MailWarning } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from './auth';

/** Shown until the account's email is confirmed. Claims and recovery depend on it. */
export function EmailVerifyBanner() {
  const { user } = useAuth();
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | string>('idle');
  if (!user || user.emailVerified !== false) return null;

  async function resend() {
    setState('busy');
    try {
      const r = await api.post<{ outcome: string }>('/api/auth/resend-verification');
      setState(
        r.outcome === 'sent'
          ? 'sent'
          : r.outcome === 'unavailable'
            ? 'Email delivery is not available right now.'
            : 'sent',
      );
    } catch (e) {
      setState(errorMessage(e));
    }
  }

  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-amber-ink/30 bg-amber-soft px-4 py-3 text-sm text-amber-ink"
    >
      <MailWarning className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">
        Confirm your email address ({user.email}). Until then you cannot claim certificates or
        recover this account by email.
      </span>
      {state === 'sent' ? (
        <span>Link sent. Check your inbox.</span>
      ) : (
        <Button
          size="sm"
          variant="outline"
          disabled={state === 'busy'}
          onClick={() => void resend()}
        >
          {state === 'busy' ? 'Sending…' : 'Send confirmation link'}
        </Button>
      )}
      {state !== 'idle' && state !== 'busy' && state !== 'sent' && (
        <span role="alert">{state}</span>
      )}
    </div>
  );
}
