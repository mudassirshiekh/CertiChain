import { FileDropzone } from '@/components/ui/file-dropzone';
import { STARTER_CATEGORIES, STARTER_TEMPLATES, type StarterCategory } from '@certichain/shared';
import { ArrowLeft, FileUp, LayoutTemplate, PenLine } from 'lucide-react';
import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  useCreateFromStarter,
  useImportBackground,
  useUploadBackground,
} from '@/features/templates/api';
import { errorMessage } from '@/lib/api';
import { CustomThumb } from './CustomThumb';
import {
  ImportError,
  detectOrientation,
  prepareImport,
  type PreparedImport,
} from './importBackground';

type View = 'home' | 'choose' | 'upload' | 'scratch';
type Fit = 'contain' | 'cover' | 'fill';

const FITS: { value: Fit; label: string; help: string }[] = [
  { value: 'cover', label: 'Fill', help: 'Cover the page and crop the edges (recommended)' },
  { value: 'contain', label: 'Fit', help: 'Show the whole design, leaving margins if needed' },
  { value: 'fill', label: 'Stretch', help: 'Match the page exactly, which can distort the design' },
];

function Gallery({ onPick, busy }: { onPick: (key: string) => void; busy: string | null }) {
  const [category, setCategory] = useState<StarterCategory | 'All'>('All');
  const cats = STARTER_CATEGORIES.filter((c) => STARTER_TEMPLATES.some((s) => s.category === c));
  const shown = STARTER_TEMPLATES.filter((s) => category === 'All' || s.category === category);
  return (
    <div className="grid grid-cols-1 gap-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Template categories">
        {(['All', ...cats] as const).map((c) => (
          <Button
            key={c}
            size="sm"
            variant={category === c ? 'default' : 'outline'}
            aria-pressed={category === c}
            onClick={() => setCategory(c)}
          >
            {c}
          </Button>
        ))}
      </div>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {shown.map((s) => (
          <li key={s.key} className="grid grid-cols-1 content-start gap-2 rounded-xl border p-3">
            <CustomThumb design={s.build()} />
            <div>
              <h3 className="text-sm font-medium">{s.name}</h3>
              <p className="text-xs text-muted-foreground">
                {s.category} · {s.description}
              </p>
            </div>
            <Button size="sm" disabled={busy !== null} onClick={() => onPick(s.key)}>
              {busy === s.key ? 'Creating…' : `Use “${s.name}”`}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function UploadFlow({ onDone }: { onDone: (id: string) => void }) {
  const upload = useUploadBackground();
  const create = useImportBackground();
  const [prepared, setPrepared] = useState<PreparedImport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [fit, setFit] = useState<Fit>('cover');
  const [name, setName] = useState('');

  const preview = useMemo(() => (prepared ? URL.createObjectURL(prepared.blob) : null), [prepared]);
  useEffect(() => () => (preview ? URL.revokeObjectURL(preview) : undefined), [preview]);

  async function pick(ev: ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setError(null);
    setPrepared(null);
    setReading(true);
    try {
      const p = await prepareImport(file);
      setPrepared(p);
      setName(file.name.replace(/\.[^.]+$/, '').slice(0, 100) || 'Imported design');
    } catch (e) {
      setError(e instanceof ImportError ? e.message : 'This file could not be imported.');
    } finally {
      setReading(false);
    }
  }

  const orientation = prepared ? detectOrientation(prepared.width, prepared.height) : null;

  return (
    <div className="grid grid-cols-1 gap-4">
      <div role="note" className="rounded-lg border bg-muted/40 p-3 text-sm">
        <p className="font-medium">Upload your own certificate design</p>
        <p className="text-muted-foreground">
          PNG, JPEG or a single-page PDF, up to 15 MB. Your design becomes a flat background
          picture: its own text and shapes cannot be edited individually afterwards. You then add
          the recipient name, title, dates, signature, certificate ID and QR code on top, and those
          stay fully editable. PDFs are converted in your browser; no scripts run.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-1.5">
        <label htmlFor="import-file" className="text-sm font-medium">
          Design file
        </label>
        <FileDropzone
          id="import-file"
          label="Design file"
          accept="image/png,image/jpeg,application/pdf,.png,.jpg,.jpeg,.pdf"
          hint="PNG, JPEG or single-page PDF, up to 15 MB"
          busy={reading}
          onChange={(e) => void pick(e)}
        />
        {reading && (
          <p role="status" className="text-sm text-muted-foreground">
            Preparing your design…
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>

      {prepared && preview && orientation && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="grid grid-cols-1 content-start gap-2">
            <img
              src={preview}
              alt="Preview of your design"
              className="w-full rounded-lg border bg-white object-contain"
              style={{ aspectRatio: orientation === 'landscape' ? '1.414' : '0.707' }}
            />
            <p className="text-xs text-muted-foreground" data-testid="detected">
              {orientation === 'landscape' ? 'Landscape' : 'Portrait'} detected · {prepared.width} ×{' '}
              {prepared.height} px
              {prepared.source === 'pdf' ? ' · converted from PDF' : ''}
            </p>
          </div>
          <div className="grid grid-cols-1 content-start gap-3">
            <div className="grid grid-cols-1 gap-1.5">
              <label htmlFor="import-name" className="text-sm font-medium">
                Template name
              </label>
              <Input
                id="import-name"
                value={name}
                maxLength={120}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <fieldset className="grid grid-cols-1 gap-1.5">
              <legend className="text-sm font-medium">How should it fill the page?</legend>
              {FITS.map((f) => (
                <label key={f.value} className="flex items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name="import-fit"
                    className="mt-1"
                    checked={fit === f.value}
                    onChange={() => setFit(f.value)}
                  />
                  <span>
                    <span className="font-medium">{f.label}</span>
                    <span className="block text-xs text-muted-foreground">{f.help}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <Button
              disabled={upload.isPending || create.isPending || name.trim().length < 2}
              onClick={() =>
                upload.mutate(prepared.blob, {
                  onSuccess: (asset) =>
                    create.mutate(
                      { assetId: asset.id, name: name.trim(), fit },
                      {
                        onSuccess: (t) => onDone(t.id),
                        onError: (e) => toast.error(errorMessage(e)),
                      },
                    ),
                  onError: (e) => toast.error(errorMessage(e)),
                })
              }
            >
              {upload.isPending || create.isPending ? 'Creating…' : 'Create template'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Three ways in: choose a starter, upload your own design, or start from a blank page. */
export function NewDesignDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const createStarter = useCreateFromStarter();
  const navigate = useNavigate();
  const [view, setView] = useState<View>('home');
  const [busy, setBusy] = useState<string | null>(null);

  const changeOpen = (o: boolean) => {
    if (!o) {
      setView('home');
      setBusy(null);
    }
    onOpenChange(o);
  };

  const open_ = (id: string) => {
    onOpenChange(false);
    void navigate(`/templates/${id}/design`);
  };
  const start = (key: string) => {
    setBusy(key);
    createStarter.mutate(
      { key },
      {
        onSuccess: (t) => open_(t.id),
        onError: (e) => {
          setBusy(null);
          toast.error(errorMessage(e));
        },
      },
    );
  };

  const entry = (icon: React.ReactNode, title: string, text: string, to: View) => (
    <button
      type="button"
      onClick={() => setView(to)}
      className="grid grid-cols-1 content-start gap-1.5 rounded-xl border p-4 text-left transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span className="flex items-center gap-2 font-medium">
        {icon} {title}
      </span>
      <span className="text-xs text-muted-foreground">{text}</span>
    </button>
  );

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent className="max-h-[90dvh] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>
            {view === 'home'
              ? 'New custom design'
              : view === 'choose'
                ? 'Choose a template'
                : view === 'upload'
                  ? 'Upload your design'
                  : 'Start from scratch'}
          </DialogTitle>
          <DialogDescription>
            Everything stays editable, and your built-in templates and earlier designs are never
            changed.
          </DialogDescription>
        </DialogHeader>
        {view !== 'home' && (
          <Button variant="ghost" size="sm" className="w-fit" onClick={() => setView('home')}>
            <ArrowLeft /> All options
          </Button>
        )}
        {view === 'home' && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {entry(
              <LayoutTemplate className="size-4" aria-hidden />,
              'Choose a template',
              'Seven professional, fully editable designs.',
              'choose',
            )}
            {entry(
              <FileUp className="size-4" aria-hidden />,
              'Upload your design',
              'Use a PNG, JPEG or single-page PDF you already have.',
              'upload',
            )}
            {entry(
              <PenLine className="size-4" aria-hidden />,
              'Start from scratch',
              'A blank landscape or portrait page.',
              'scratch',
            )}
          </div>
        )}
        {view === 'choose' && <Gallery onPick={start} busy={busy} />}
        {view === 'upload' && <UploadFlow onDone={open_} />}
        {view === 'scratch' && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(
              [
                ['blank-landscape', 'Landscape', 'aspect-[1.414]'],
                ['blank-portrait', 'Portrait', 'aspect-[0.707]'],
              ] as const
            ).map(([key, label, ratio]) => (
              <div
                key={key}
                className="grid grid-cols-1 justify-items-center gap-2 rounded-xl border p-3"
              >
                <div className={`w-32 rounded border bg-white ${ratio}`} aria-hidden />
                <Button size="sm" disabled={busy !== null} onClick={() => start(key)}>
                  {busy === key ? 'Creating…' : `Blank ${label.toLowerCase()} page`}
                </Button>
              </div>
            ))}
            <p className="text-xs text-muted-foreground sm:col-span-2">
              A blank page still includes the verification QR code and the certificate ID, which
              every certificate must show.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
