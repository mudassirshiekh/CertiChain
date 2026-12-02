import { EmailVerifyBanner } from '@/features/auth/EmailVerifyBanner';
import { CircleCheck, KeyRound } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { Pill } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/features/auth/auth';
import { AuthLayout } from '@/layouts/AuthLayout';
import { errorMessage, isApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useClaimPreview, useRedeemClaim } from './api';

/**
 * Public landing page for a claim link. It reveals only the institution and a hint of the invited
 * email; the claim itself needs a signed-in student account whose email matches (checked by the API).
 */
export function ClaimPage() {
  const { token = '' } = useParams();
  const preview = useClaimPreview(token);
  const { me, role, isLoading } = useAuth();
  const redeem = useRedeemClaim();
  const navigate = useNavigate();
  const next = encodeURIComponent(`/claim/${token}`);

  let body;
  if (preview.isLoading || isLoading) {
    body = <Skeleton className="h-28 rounded-lg" aria-label="Checking the claim link" />;
  } else if (preview.isError) {
    body = (
      <div role="alert" className="grid gap-3 text-sm">
        <p className="font-medium">{errorMessage(preview.error)}</p>
        <p className="text-muted-foreground">
          Ask your institution to send you a new claim link. Links work once and expire.
        </p>
        <Button asChild variant="outline" size="sm">
          <Link to="/student">Go to my certificates</Link>
        </Button>
      </div>
    );
  } else if (preview.data) {
    const p = preview.data;
    body = (
      <div className="grid gap-4 text-sm">
        <p>
          <strong>{p.institutionName}</strong> invited <strong>{p.emailHint}</strong> to add the
          certificates it issued to a personal CertiChain account.
        </p>
        <p className="text-xs text-muted-foreground">
          This link works once and expires {formatDateTime(p.expiresAt)}.
        </p>
        {!me ? (
          <div className="grid gap-2">
            <p className="text-muted-foreground">
              Sign in or create a student account that uses the invited email address.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button asChild>
                <Link to={`/student/register?next=${next}`}>Create a student account</Link>
              </Button>
              <Button asChild variant="outline">
                <Link to={`/student/login?next=${next}`}>Sign in</Link>
              </Button>
            </div>
          </div>
        ) : role !== 'STUDENT' ? (
          <p role="alert" className="rounded-lg border bg-muted/40 p-3">
            You are signed in with an institution account. Sign out and use a student account to
            claim certificates.
          </p>
        ) : redeem.isSuccess ? (
          <p role="status" className="flex items-center gap-2 font-medium text-teal">
            <CircleCheck className="size-4" aria-hidden /> Added {redeem.data.certificates}{' '}
            certificate{redeem.data.certificates === 1 ? '' : 's'} from{' '}
            {redeem.data.institutionName}.
          </p>
        ) : (
          <div className="grid gap-2">
            <EmailVerifyBanner />
            {redeem.isError && (
              <p role="alert" className="text-destructive">
                {errorMessage(redeem.error)}
                {isApiError(redeem.error) && redeem.error.code === 'CLAIM_EMAIL_MISMATCH'
                  ? ' You can sign out and create an account with that address.'
                  : ''}
              </p>
            )}
            <Button
              disabled={redeem.isPending}
              onClick={() =>
                redeem.mutate(token, {
                  onSuccess: () => toast.success('Certificates added to your account'),
                })
              }
            >
              <KeyRound /> {redeem.isPending ? 'Claiming…' : 'Claim my certificates'}
            </Button>
          </div>
        )}
        {redeem.isSuccess && (
          <Button onClick={() => navigate('/student', { replace: true })}>
            View my certificates
          </Button>
        )}
      </div>
    );
  }
  return (
    <AuthLayout
      title="Claim your certificates"
      description="Bind the certificates your institution issued to you to your own account."
      footer={<Pill tone="neutral">Certificate IDs and emails alone never grant ownership</Pill>}
    >
      {body}
    </AuthLayout>
  );
}
