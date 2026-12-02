import { ExternalLink, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import type { Institution } from '@/lib/types';
import { useRemoveLogo, useUpdateInstitution, useUploadLogo } from './api';

const MAX_LOGO = 200 * 1024;

/**
 * Admin controls for the public institution profile. Publication is an explicit opt-in and stays
 * off until the admin confirms exactly what becomes public. Nothing private is ever part of it.
 */
export function PublicProfilePanel({ institution }: { institution: Institution }) {
  const update = useUpdateInstitution();
  const upload = useUploadLogo();
  const remove = useRemoveLogo();
  const fileRef = useRef<HTMLInputElement>(null);
  const [description, setDescription] = useState(institution.description ?? '');
  const [confirm, setConfirm] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [logoVersion, setLogoVersion] = useState(0);
  const published = institution.publicProfileEnabled;
  const approved = institution.status === 'APPROVED';
  const dirty = description.trim() !== (institution.description ?? '');

  function pickLogo(file: File | undefined) {
    setLogoError(null);
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      setLogoError('Choose a PNG or JPEG image.');
      return;
    }
    if (file.size > MAX_LOGO) {
      setLogoError('The logo must be 200 KB or smaller.');
      return;
    }
    upload.mutate(file, {
      onSuccess: () => {
        setLogoVersion((v) => v + 1);
        toast.success('Logo saved');
      },
      onError: (e) => setLogoError(errorMessage(e)),
    });
    if (fileRef.current) fileRef.current.value = '';
  }

  return (
    <Panel
      title="Public profile"
      description={
        published
          ? 'Your institution has a public page. Withdraw it at any time.'
          : 'Off by default. Nothing is public until you publish.'
      }
      bodyClassName="grid gap-5 p-5"
    >
      <div className="grid gap-1.5">
        <label htmlFor="profile-description" className="text-sm font-medium">
          Description <span className="text-muted-foreground">(optional)</span>
        </label>
        <textarea
          id="profile-description"
          className="min-h-24 rounded-md border bg-background px-3 py-2 text-sm"
          maxLength={1000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">{description.length}/1000</span>
          <Button
            size="sm"
            variant="outline"
            disabled={!dirty || update.isPending}
            onClick={() =>
              update.mutate(
                { description: description.trim() || null },
                {
                  onSuccess: () => toast.success('Description saved'),
                  onError: (e) => toast.error(errorMessage(e)),
                },
              )
            }
          >
            Save description
          </Button>
        </div>
      </div>

      <div className="grid gap-2">
        <span className="text-sm font-medium">Logo (optional)</span>
        <div className="flex flex-wrap items-center gap-3">
          {institution.logoMimeType ? (
            <img
              src={`/api/institution/logo?v=${logoVersion}`}
              alt="Current logo"
              className="size-16 rounded border bg-white object-contain"
            />
          ) : (
            <div className="grid size-16 place-items-center rounded border text-xs text-muted-foreground">
              None
            </div>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg"
            className="sr-only"
            aria-label="Upload logo"
            onChange={(e) => pickLogo(e.target.files?.[0])}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={upload.isPending}
            onClick={() => fileRef.current?.click()}
          >
            <Upload /> {upload.isPending ? 'Uploading…' : 'Upload logo'}
          </Button>
          {institution.logoMimeType && (
            <Button
              size="sm"
              variant="ghost"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(undefined, {
                  onSuccess: () => toast.success('Logo removed'),
                  onError: (e) => setLogoError(errorMessage(e)),
                })
              }
            >
              <Trash2 /> Remove
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">PNG or JPEG, up to 200 KB.</p>
        {logoError && (
          <p role="alert" className="text-sm text-destructive">
            {logoError}
          </p>
        )}
      </div>

      <div className="grid gap-2 rounded-lg border bg-muted/30 p-3 text-sm">
        <p className="font-medium">What the public page shows</p>
        <p className="text-muted-foreground">
          Name, logo, description and website, your verification status, record counts, the registry
          address and issuer ID, and the issuing wallet addresses authorised for you.
        </p>
        <p className="font-medium">What is never shown</p>
        <p className="text-muted-foreground">
          Contact email, staff names or emails, recipients, certificate lists or any personal data.
          The website field is edited in the Institution panel above.
        </p>
      </div>

      {published ? (
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/institutions/${institution.slug}`}
            className="inline-flex items-center gap-1 text-sm underline underline-offset-4"
          >
            View public profile <ExternalLink className="size-3.5" aria-hidden />
          </Link>
          <Button
            size="sm"
            variant="outline"
            disabled={update.isPending}
            onClick={() =>
              update.mutate(
                { publicProfileEnabled: false },
                {
                  onSuccess: () => toast.success('Public profile withdrawn'),
                  onError: (e) => toast.error(errorMessage(e)),
                },
              )
            }
          >
            Unpublish
          </Button>
        </div>
      ) : (
        <div className="grid gap-2">
          {!approved && (
            <p role="status" className="rounded-lg border bg-amber-soft px-3 py-2 text-sm">
              A public profile can be published after the platform approves your institution.
            </p>
          )}
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={confirm}
              disabled={!approved}
              onChange={(e) => setConfirm(e.target.checked)}
            />
            I understand the details above become visible to anyone with the link.
          </label>
          <Button
            className="w-fit"
            disabled={!approved || !confirm || update.isPending}
            onClick={() =>
              update.mutate(
                { publicProfileEnabled: true, acknowledgePublic: true },
                {
                  onSuccess: () => toast.success('Public profile published'),
                  onError: (e) => toast.error(errorMessage(e)),
                },
              )
            }
          >
            {update.isPending ? 'Publishing…' : 'Publish public profile'}
          </Button>
        </div>
      )}
    </Panel>
  );
}
