import {
  BADGE_CATEGORIES,
  BADGE_ICONS,
  BADGE_LIMITS,
  BADGE_STYLES,
  type BadgeDefinitionView,
} from '@certichain/shared';
import { Archive, Award, ImagePlus, Link2, Plus, Undo2, X } from 'lucide-react';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { Field } from '@/components/form';
import { EmptyState, ErrorState, PageHeader, Panel } from '@/components/page';
import { Pill } from '@/components/status';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/features/auth/auth';
import { errorMessage } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useCertificates } from '../certificates/api';
import { useRecipients } from '../recipients/api';
import { BadgeArt } from './BadgeArt';
import { BADGE_STYLE_LABEL } from './badgeStyle';
import {
  useAwardBadge,
  useBadgeAwards,
  useBadges,
  useRevokeAward,
  useSaveBadge,
  useUploadBadgeImage,
} from './api';

const STATE_TONE = { active: 'teal', expired: 'neutral', revoked: 'red' } as const;

const EMPTY = {
  name: '',
  description: '',
  category: 'Technical' as string,
  criteria: '',
  style: 'shield' as (typeof BADGE_STYLES)[number],
  icon: 'award' as (typeof BADGE_ICONS)[number],
  color: '#0f766e',
  imageAssetId: null as string | null,
  imageUrl: null as string | null,
  validityDays: '' as string,
};

function EditorDialog({
  badge,
  open,
  onOpenChange,
}: {
  badge: BadgeDefinitionView | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const save = useSaveBadge();
  const upload = useUploadBadgeImage();
  const [f, setF] = useState(() =>
    badge
      ? { ...badge, validityDays: badge.validityDays ? String(badge.validityDays) : '' }
      : EMPTY,
  );
  const set = <K extends keyof typeof EMPTY>(k: K, v: (typeof EMPTY)[K]) =>
    setF((p) => ({ ...p, [k]: v }));
  const days = f.validityDays.trim() === '' ? null : Number(f.validityDays);
  const daysBad =
    days !== null && (!Number.isInteger(days) || days < 1 || days > BADGE_LIMITS.maxValidityDays);

  async function pick(ev: ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    upload.mutate(file, {
      onSuccess: (a) => setF((p) => ({ ...p, imageAssetId: a.id, imageUrl: a.url })),
      onError: (e) => toast.error(errorMessage(e)),
    });
  }

  function submit(ev: FormEvent) {
    ev.preventDefault();
    if (daysBad) return;
    const body = {
      name: f.name.trim(),
      description: f.description.trim(),
      category: f.category,
      criteria: f.criteria.trim(),
      style: f.style,
      icon: f.icon,
      color: f.color,
      imageAssetId: f.imageAssetId,
      validityDays: days,
    };
    save.mutate(
      { id: badge?.id, body },
      {
        onSuccess: () => {
          toast.success(badge ? 'Badge updated' : 'Badge created');
          onOpenChange(false);
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{badge ? 'Edit badge' : 'New skill badge'}</DialogTitle>
          <DialogDescription>
            Badges already awarded keep the design and wording they were awarded with.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={submit}
          className="grid grid-cols-1 gap-5 sm:grid-cols-[minmax(0,1fr)_200px]"
        >
          <div className="grid grid-cols-1 content-start gap-3">
            <Field label="Name">
              <Input
                id="b-name"
                value={f.name}
                maxLength={100}
                required
                onChange={(e) => set('name', e.target.value)}
              />
            </Field>
            <Field label="Skill category">
              <select
                id="b-cat"
                className="h-9 rounded-md border bg-background px-3 text-sm"
                value={f.category}
                onChange={(e) => set('category', e.target.value)}
              >
                {BADGE_CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            <Field label="Description">
              <Textarea
                id="b-desc"
                rows={3}
                maxLength={1000}
                value={f.description}
                required
                onChange={(e) => set('description', e.target.value)}
              />
            </Field>
            <Field label="Criteria" hint="What a person must have done to earn it">
              <Textarea
                id="b-crit"
                rows={3}
                maxLength={2000}
                value={f.criteria}
                required
                onChange={(e) => set('criteria', e.target.value)}
              />
            </Field>
            <Field
              label="Valid for (days)"
              hint="Leave empty if the badge never expires"
              error={
                daysBad
                  ? `Enter a whole number from 1 to ${BADGE_LIMITS.maxValidityDays}`
                  : undefined
              }
            >
              <Input
                id="b-days"
                inputMode="numeric"
                value={f.validityDays}
                onChange={(e) => set('validityDays', e.target.value)}
              />
            </Field>
            <fieldset className="grid grid-cols-1 gap-2">
              <legend className="mb-1 text-sm font-medium">Design</legend>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Badge style">
                {BADGE_STYLES.map((s) => (
                  <Button
                    key={s}
                    type="button"
                    size="sm"
                    variant={f.style === s ? 'default' : 'outline'}
                    aria-pressed={f.style === s}
                    onClick={() => set('style', s)}
                  >
                    {BADGE_STYLE_LABEL[s]}
                  </Button>
                ))}
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Badge icon">
                {BADGE_ICONS.map((i) => (
                  <Button
                    key={i}
                    type="button"
                    size="sm"
                    variant={f.icon === i ? 'default' : 'outline'}
                    aria-pressed={f.icon === i}
                    disabled={!!f.imageAssetId}
                    onClick={() => set('icon', i)}
                    className="capitalize"
                  >
                    {i}
                  </Button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-sm">
                  Colour
                  <input
                    type="color"
                    aria-label="Badge colour"
                    value={f.color}
                    onChange={(e) => set('color', e.target.value)}
                    className="h-8 w-12 rounded border"
                  />
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm hover:bg-muted/50">
                  <ImagePlus className="size-4" aria-hidden />
                  {upload.isPending ? 'Uploading…' : 'Upload emblem'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg"
                    className="sr-only"
                    onChange={(e) => void pick(e)}
                  />
                </label>
                {f.imageAssetId && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setF((p) => ({ ...p, imageAssetId: null, imageUrl: null }))}
                  >
                    <X /> Remove emblem
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                Emblem: a square PNG or JPEG, {BADGE_LIMITS.minImageSide}–
                {BADGE_LIMITS.maxImageSide} px, up to {BADGE_LIMITS.maxImageBytes / 1024} KB.
              </p>
            </fieldset>
          </div>
          <div
            className="grid grid-cols-1 content-start justify-items-center gap-2"
            aria-label="Badge preview"
          >
            <BadgeArt design={f} size={180} title={f.name || 'Badge preview'} />
            <p className="text-center text-sm font-medium">{f.name || 'Badge name'}</p>
            <p className="text-center text-xs text-muted-foreground">{f.category}</p>
          </div>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending || daysBad || f.name.trim().length < 2}>
              {save.isPending ? 'Saving…' : badge ? 'Save changes' : 'Create badge'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AwardDialog({ badge, onClose }: { badge: BadgeDefinitionView; onClose: () => void }) {
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [certId, setCertId] = useState('');
  const recipients = useRecipients({
    page: 1,
    pageSize: 20,
    ...(search.trim() && { search: search.trim() }),
  });
  const single = picked.length === 1 ? picked[0]! : null;
  const certs = useCertificates(
    { recipientId: single ?? undefined, status: 'ISSUED', pageSize: 50 },
    { enabled: single !== null },
  );
  const award = useAwardBadge(badge.id);
  const toggle = (id: string) => {
    setCertId('');
    setPicked((p) =>
      p.includes(id) ? p.filter((x) => x !== id) : [...p, id].slice(0, BADGE_LIMITS.maxAwardBatch),
    );
  };
  const items = recipients.data?.data ?? [];

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Award “{badge.name}”</DialogTitle>
          <DialogDescription>
            Choose who earned it. Nothing is awarded automatically. Each award gets its own public
            verification ID.
          </DialogDescription>
        </DialogHeader>
        <Input
          aria-label="Search recipients"
          placeholder="Search recipients by name or email"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <ul className="max-h-56 overflow-y-auto rounded-lg border">
          {recipients.isPending && <li className="p-3 text-sm text-muted-foreground">Loading…</li>}
          {recipients.isError && (
            <li className="p-3">
              <ErrorState error={recipients.error} className="py-4" />
            </li>
          )}
          {recipients.isSuccess && items.length === 0 && (
            <li className="p-3 text-sm text-muted-foreground">
              No recipients found. Recipients are created when you issue a certificate.
            </li>
          )}
          {items.map((r) => (
            <li key={r.id} className="border-b last:border-0">
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/40">
                <input
                  type="checkbox"
                  checked={picked.includes(r.id)}
                  onChange={() => toggle(r.id)}
                />
                <span className="min-w-0">
                  <span className="block truncate font-medium">{r.fullName}</span>
                  <span className="block truncate text-xs text-muted-foreground">{r.email}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        {single && (
          <Field
            label="Link a certificate (optional)"
            hint="Its blockchain evidence is shown on the badge page. Badge itself stays off-chain."
          >
            <select
              id="a-cert"
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={certId}
              onChange={(e) => setCertId(e.target.value)}
            >
              <option value="">No linked certificate</option>
              {(certs.data?.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} · {c.code}
                </option>
              ))}
            </select>
          </Field>
        )}
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">{picked.length} selected</p>
          <Button
            disabled={picked.length === 0 || award.isPending}
            onClick={() =>
              award.mutate(
                { recipientIds: picked, ...(certId && { certificateId: certId }) },
                {
                  onSuccess: (r) => {
                    toast.success(
                      `${r.awarded.length} awarded${r.skipped.length ? `, ${r.skipped.length} already had it` : ''}`,
                    );
                    onClose();
                  },
                  onError: (e) => toast.error(errorMessage(e)),
                },
              )
            }
          >
            <Award /> {award.isPending ? 'Awarding…' : 'Award badge'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AwardsDialog({
  badge,
  canManage,
  onClose,
}: {
  badge: BadgeDefinitionView;
  canManage: boolean;
  onClose: () => void;
}) {
  const awards = useBadgeAwards(badge.id);
  const revoke = useRevokeAward();
  const [target, setTarget] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Awards of “{badge.name}”</DialogTitle>
          <DialogDescription>
            Revoking a badge makes its public page show it as revoked.
          </DialogDescription>
        </DialogHeader>
        {awards.isPending && <Skeleton className="h-24" />}
        {awards.isError && (
          <ErrorState error={awards.error} onRetry={() => void awards.refetch()} />
        )}
        {awards.isSuccess && awards.data.length === 0 && (
          <EmptyState
            icon={Award}
            title="Not awarded yet"
            description="Use “Award” to give this badge to recipients."
          />
        )}
        <ul className="grid grid-cols-1 gap-2">
          {awards.data?.map((a) => (
            <li key={a.id} className="rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{a.recipientName}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {a.recipientEmail}
                  </span>
                </span>
                <Pill tone={STATE_TONE[a.state]}>
                  {a.state[0]!.toUpperCase() + a.state.slice(1)}
                </Pill>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Awarded {formatDate(a.awardedAt)}
                {a.expiresAt && ` · expires ${formatDate(a.expiresAt)}`}
                {a.certificateCode && ` · linked to ${a.certificateCode}`}
                {a.revocationReason && ` · ${a.revocationReason}`}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button asChild size="sm" variant="outline">
                  <Link to={`/badges/${a.verifyId}`} target="_blank">
                    <Link2 /> {a.verifyId}
                  </Link>
                </Button>
                {canManage && a.state !== 'revoked' && target !== a.id && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setTarget(a.id);
                      setReason('');
                    }}
                  >
                    Revoke
                  </Button>
                )}
              </div>
              {target === a.id && (
                <div className="mt-2 grid grid-cols-1 gap-2">
                  <Input
                    aria-label="Reason for revoking"
                    placeholder="Reason (shown in your records)"
                    value={reason}
                    maxLength={500}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={reason.trim().length < 3 || revoke.isPending}
                      onClick={() =>
                        revoke.mutate(
                          { id: a.id, reason: reason.trim() },
                          {
                            onSuccess: () => {
                              toast.success('Badge revoked');
                              setTarget(null);
                              void awards.refetch();
                            },
                            onError: (e) => toast.error(errorMessage(e)),
                          },
                        )
                      }
                    >
                      {revoke.isPending ? 'Revoking…' : 'Confirm revoke'}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setTarget(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

export function BadgesPage() {
  const { isAdmin } = useAuth();
  const badges = useBadges();
  const save = useSaveBadge();
  const [editing, setEditing] = useState<BadgeDefinitionView | 'new' | null>(null);
  const [awarding, setAwarding] = useState<BadgeDefinitionView | null>(null);
  const [viewing, setViewing] = useState<BadgeDefinitionView | null>(null);

  return (
    <div>
      <PageHeader
        title="Skill badges"
        description="Recognise specific skills. Badges are off-chain records of your institution; a linked certificate can add blockchain evidence."
        actions={
          isAdmin && (
            <Button onClick={() => setEditing('new')}>
              <Plus /> New badge
            </Button>
          )
        }
      />
      {badges.isPending ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-56" />
          ))}
        </div>
      ) : badges.isError ? (
        <Panel>
          <ErrorState error={badges.error} onRetry={() => void badges.refetch()} />
        </Panel>
      ) : badges.data.length === 0 ? (
        <Panel>
          <EmptyState
            icon={Award}
            title="No badges yet"
            description={
              isAdmin
                ? 'Create your first badge, then award it to recipients.'
                : 'An institution admin can create badges.'
            }
            action={
              isAdmin ? (
                <Button onClick={() => setEditing('new')}>
                  <Plus /> New badge
                </Button>
              ) : undefined
            }
          />
        </Panel>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {badges.data.map((b) => (
            <li
              key={b.id}
              className="grid grid-cols-1 content-start gap-3 rounded-xl border bg-card p-4"
            >
              <div className="flex items-start gap-3">
                <BadgeArt design={b} size={72} title={b.name} />
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold" title={b.name}>
                    {b.name}
                  </h2>
                  <p className="text-xs text-muted-foreground">{b.category}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <Pill tone={b.status === 'ACTIVE' ? 'teal' : 'neutral'}>
                      {b.status === 'ACTIVE' ? 'Active' : 'Archived'}
                    </Pill>
                    <Pill tone="navy" dot={false}>
                      {b.awardCount} awarded
                    </Pill>
                  </div>
                </div>
              </div>
              <p className="line-clamp-3 text-sm text-muted-foreground">{b.description}</p>
              <div className="flex flex-wrap gap-2">
                {isAdmin && b.status === 'ACTIVE' && (
                  <Button size="sm" onClick={() => setAwarding(b)}>
                    <Award /> Award
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => setViewing(b)}>
                  Awards
                </Button>
                {isAdmin && (
                  <Button size="sm" variant="outline" onClick={() => setEditing(b)}>
                    Edit
                  </Button>
                )}
                {isAdmin && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={save.isPending}
                    onClick={() =>
                      save.mutate(
                        {
                          id: b.id,
                          body: { status: b.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE' },
                        },
                        { onError: (e) => toast.error(errorMessage(e)) },
                      )
                    }
                  >
                    {b.status === 'ACTIVE' ? (
                      <>
                        <Archive /> Archive
                      </>
                    ) : (
                      <>
                        <Undo2 /> Restore
                      </>
                    )}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <EditorDialog
          key={editing === 'new' ? 'new' : editing.id}
          badge={editing === 'new' ? null : editing}
          open
          onOpenChange={(o) => !o && setEditing(null)}
        />
      )}
      {awarding && <AwardDialog badge={awarding} onClose={() => setAwarding(null)} />}
      {viewing && (
        <AwardsDialog badge={viewing} canManage={isAdmin} onClose={() => setViewing(null)} />
      )}
    </div>
  );
}
