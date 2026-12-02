import { Copy, Download, ExternalLink, Lock, QrCode, Share2 } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Panel } from '@/components/page';
import { LinkedInIcon, WhatsAppIcon } from '@/components/brand/SocialIcons';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { qrBlob, qrDataUrl, renderAchievementCard, saveBlob } from './card';
import {
  cardFileName,
  linkedinAddToProfileUrl,
  linkedinShareUrl,
  linkProblem,
  lockReason,
  sharePolicy,
  shareText,
  whatsappUrl,
  type Shareable,
  type ShareOptions,
} from './lib';

async function copy(text: string, message: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(message);
    return true;
  } catch {
    toast.error('Could not copy to the clipboard. Select the text and copy it manually.');
    return false;
  }
}

/**
 * One sharing action. When the certificate is not eligible the button stays visible but disabled, with a
 * lock icon and the reason in a tooltip (the wrapper takes focus because a disabled button cannot).
 */
function ShareAction({
  icon,
  label,
  reason,
  onClick,
  primary,
}: {
  icon: React.ReactNode;
  label: string;
  reason: string | null;
  onClick: () => void;
  primary?: boolean;
}) {
  const reasonId = useId();
  const button = (
    <Button
      variant={primary ? 'default' : 'outline'}
      className="w-full justify-start"
      disabled={reason !== null}
      aria-describedby={reason ? reasonId : undefined}
      onClick={onClick}
    >
      {icon} <span className="truncate">{label}</span>
      {reason && <Lock className="ml-auto size-3.5 opacity-70" aria-hidden />}
    </Button>
  );
  if (!reason) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="block rounded-md">
          {button}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-64 text-center">{reason}</TooltipContent>
      <span id={reasonId} className="sr-only">
        {reason}
      </span>
    </Tooltip>
  );
}

const open = (url: string) => window.open(url, '_blank', 'noopener,noreferrer');

/**
 * Sharing controls for one certificate. Everything is local: no social login, no automatic posting,
 * no data sent anywhere until the person clicks a button and finishes in the other app. Optional
 * personal details (name, grade) stay out unless explicitly ticked, and the preview shows exactly
 * what will be shared.
 */
export function SharePanel({ cert, voice }: { cert: Shareable; voice: ShareOptions['voice'] }) {
  const ids = useId();
  const [includeName, setIncludeName] = useState(false);
  const [includeGrade, setIncludeGrade] = useState(false);
  const [edited, setEdited] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [card, setCard] = useState<string | null>(null);
  const options: ShareOptions = { includeName, includeGrade, voice };
  const policy = sharePolicy(cert);
  const problem = linkProblem(cert.verifyUrl);
  const generated = useMemo(
    () => shareText(cert, options),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cert, includeName, includeGrade, voice],
  );
  const text = edited ?? generated;

  useEffect(() => {
    let alive = true;
    void qrDataUrl(cert.verifyUrl, 240)
      .then((u) => alive && setQr(u))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [cert.verifyUrl]);

  useEffect(() => {
    if (!policy.promote) return;
    let alive = true;
    let url: string | null = null;
    void renderAchievementCard(cert, options)
      .then((b) => {
        url = URL.createObjectURL(b);
        if (alive) setCard(url);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cert, includeName, includeGrade, voice, policy.promote]);

  async function nativeShare() {
    const data = { title: cert.title, text, url: cert.verifyUrl };
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share(data);
      } catch (err) {
        if ((err as Error).name !== 'AbortError')
          await copy(text, 'Sharing failed; text copied instead');
      }
    } else {
      await copy(text, 'Sharing is not available on this device; text copied instead');
    }
  }

  const locked = lockReason(cert);

  return (
    <TooltipProvider>
      <Panel
        title="Share this certificate"
        description="Nothing is posted for you. You choose what to include, then finish in the other app."
        bodyClassName="grid gap-5 p-5"
      >
        {policy.notice && (
          <p role="alert" className="rounded-lg border bg-red-soft px-3 py-2 text-sm">
            {policy.notice}
          </p>
        )}
        {problem && (
          <p role="alert" className="rounded-lg border bg-amber-soft px-3 py-2 text-sm">
            {problem}
          </p>
        )}

        {policy.promote && (
          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">What to include</legend>
            <p className="text-xs text-muted-foreground">
              By default only the certificate title, institution and verification link are shared.
              Anyone who opens the link sees the public verification details.
            </p>
            {cert.recipientName && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={includeName}
                  onChange={(e) => setIncludeName(e.target.checked)}
                />
                Include the recipient name ({cert.recipientName}) in the text and card
              </label>
            )}
            {cert.grade && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={includeGrade}
                  onChange={(e) => setIncludeGrade(e.target.checked)}
                />
                Include the grade ({cert.grade})
              </label>
            )}
            {voice === 'institution' && (includeName || includeGrade) && (
              <p className="text-xs text-muted-foreground">
                Only share personal details with the recipient’s consent.
              </p>
            )}
          </fieldset>
        )}

        {policy.promote && (
          <div className="grid gap-1.5">
            <label htmlFor={`${ids}-text`} className="text-sm font-medium">
              Preview (you can edit the text)
            </label>
            <textarea
              id={`${ids}-text`}
              className="min-h-24 rounded-md border bg-background px-3 py-2 text-sm"
              value={text}
              onChange={(e) => setEdited(e.target.value)}
            />
            {edited !== null && (
              <button
                type="button"
                className="w-fit text-xs underline"
                onClick={() => setEdited(null)}
              >
                Reset text
              </button>
            )}
          </div>
        )}

        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_13rem]">
          <section role="group" aria-label="Sharing actions" className="grid content-start gap-3">
            <h3 className="text-sm font-medium">Share</h3>
            <div className="grid gap-2 sm:grid-cols-2">
              <ShareAction
                primary
                icon={<LinkedInIcon className="fill-current" />}
                label="Add to LinkedIn profile"
                reason={locked}
                onClick={() => open(linkedinAddToProfileUrl(cert))}
              />
              <ShareAction
                icon={<LinkedInIcon />}
                label="Share on LinkedIn"
                reason={locked}
                onClick={async () => {
                  await copy(text, 'Post text copied: paste it into LinkedIn');
                  open(linkedinShareUrl(cert.verifyUrl));
                }}
              />
              <ShareAction
                icon={<WhatsAppIcon />}
                label="Share on WhatsApp"
                reason={locked}
                onClick={() => open(whatsappUrl(text))}
              />
              <ShareAction
                icon={<Share2 />}
                label="Share…"
                reason={locked}
                onClick={() => void nativeShare()}
              />
            </div>
            <Button
              variant="secondary"
              className="w-full justify-start"
              onClick={() => void copy(cert.verifyUrl, 'Verification link copied')}
            >
              <Copy /> Copy verification link
            </Button>
            <p className="text-xs text-muted-foreground">
              {locked
                ? 'Only the verification link and QR code can be shared for this certificate.'
                : 'Nothing is sent until you finish in the other app.'}
            </p>
          </section>
          <section
            aria-label="QR code"
            className="grid content-start justify-items-center gap-3 rounded-xl border bg-muted/30 p-4"
          >
            <h3 className="self-start text-sm font-medium">Verification QR code</h3>
            {qr ? (
              <img
                src={qr}
                alt={`QR code for ${cert.verifyUrl}`}
                className="size-40 rounded-lg border bg-white p-2"
              />
            ) : (
              <div className="size-40 rounded-lg border bg-muted/40" aria-hidden />
            )}
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() =>
                void qrBlob(cert.verifyUrl).then((b) =>
                  saveBlob(b, `certichain-qr-${cert.code}.png`),
                )
              }
            >
              <QrCode /> Download QR code
            </Button>
          </section>
        </div>
        {policy.promote && (
          <section aria-label="Achievement card" className="grid content-start gap-2">
            <h3 className="text-sm font-medium">Achievement card</h3>
            {card ? (
              <img
                src={card}
                alt={`Achievement card for ${cert.title}`}
                className="w-full max-w-xl rounded-lg border"
              />
            ) : (
              <div
                className="aspect-[1200/630] w-full max-w-xl rounded-lg border bg-muted/40"
                aria-hidden
              />
            )}
            <Button
              variant="outline"
              size="sm"
              className="w-fit"
              onClick={() =>
                void renderAchievementCard(cert, options)
                  .then((b) => saveBlob(b, cardFileName(cert.code)))
                  .catch(() => toast.error('Could not create the card in this browser.'))
              }
            >
              <Download /> Download card (PNG)
            </Button>
            <p className="text-xs text-muted-foreground">
              A shareable summary, not the certificate. Your original PDF and its blockchain record
              are unchanged.
            </p>
          </section>
        )}
        <a
          href={cert.verifyUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex w-fit items-center gap-1 text-xs break-all text-muted-foreground underline-offset-4 hover:underline"
        >
          {cert.verifyUrl} <ExternalLink className="size-3 shrink-0" aria-hidden />
        </a>
      </Panel>
    </TooltipProvider>
  );
}
