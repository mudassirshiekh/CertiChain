import { DESIGN_LIMITS } from '@certichain/shared';

/**
 * Turns an uploaded certificate design (PNG, JPEG or a single-page PDF) into one flat image that can
 * be uploaded as a background. PDFs are drawn to a canvas in the browser by pdf.js with scripting
 * turned off, so nothing inside them runs and no external resource is loaded; the server only ever
 * receives (and re-validates) a PNG or JPEG, never the PDF.
 */
export const IMPORT_LIMITS = {
  /** Largest file we will even read */
  maxFileBytes: 15 * 1024 * 1024,
  /** Long side of the flattened image: A4 at 300 dpi */
  targetLongSide: 3508,
} as const;

export interface PreparedImport {
  blob: Blob;
  width: number;
  height: number;
  /** What the person uploaded */
  source: 'png' | 'jpeg' | 'pdf';
  fileName: string;
}

export class ImportError extends Error {}

type Kind = PreparedImport['source'];

/** The file's own first bytes decide what it is, never its name or declared type. */
export function sniffKind(head: Uint8Array): Kind | null {
  const hex = [...head.subarray(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (hex === '89504e470d0a1a0a') return 'png';
  if (hex.startsWith('ffd8ff')) return 'jpeg';
  const text = String.fromCharCode(...head.subarray(0, 1024));
  if (text.includes('%PDF-')) return 'pdf';
  return null;
}

const canvasBlob = (c: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) =>
    c.toBlob(
      (b) => (b ? resolve(b) : reject(new ImportError('Could not prepare the image.'))),
      type,
      quality,
    ),
  );

/** Encodes a canvas as PNG, or as high-quality JPEG when PNG would be too large to upload. */
async function encode(c: HTMLCanvasElement, preferJpeg = false) {
  if (!preferJpeg) {
    const png = await canvasBlob(c, 'image/png');
    if (png.size <= DESIGN_LIMITS.maxBackgroundBytes) return png;
  }
  const jpeg = await canvasBlob(c, 'image/jpeg', 0.92);
  if (jpeg.size > DESIGN_LIMITS.maxBackgroundBytes) {
    throw new ImportError(
      'This design is too detailed to import. Try exporting it at a lower resolution.',
    );
  }
  return jpeg;
}

async function fromImage(file: File, kind: 'png' | 'jpeg'): Promise<PreparedImport> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ImportError('This image could not be read. It may be damaged.');
  }
  const { width, height } = bitmap;
  const long = Math.max(width, height);
  if (long < DESIGN_LIMITS.minBackgroundSide) {
    bitmap.close();
    throw new ImportError(
      `This image is too small. Use at least ${DESIGN_LIMITS.minBackgroundSide} px on the long side (about 2000 px or more prints best).`,
    );
  }
  // Keep the original bytes (best quality) unless it is oversized
  if (long <= IMPORT_LIMITS.targetLongSide && file.size <= DESIGN_LIMITS.maxBackgroundBytes) {
    bitmap.close();
    return { blob: file, width, height, source: kind, fileName: file.name };
  }
  const scale = Math.min(1, IMPORT_LIMITS.targetLongSide / long);
  const c = document.createElement('canvas');
  c.width = Math.round(width * scale);
  c.height = Math.round(height * scale);
  const ctx = c.getContext('2d');
  if (!ctx) throw new ImportError('This browser cannot prepare images.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bitmap, 0, 0, c.width, c.height);
  bitmap.close();
  return {
    blob: await encode(c, kind === 'jpeg'),
    width: c.width,
    height: c.height,
    source: kind,
    fileName: file.name,
  };
}

async function fromPdf(file: File): Promise<PreparedImport> {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false, // never evaluate generated code
    enableXfa: false, // no XFA forms (they can carry scripts)
    useSystemFonts: false,
    stopAtErrors: true,
    verbosity: 0,
  });
  let pdf;
  try {
    pdf = await task.promise;
  } catch {
    throw new ImportError('This PDF could not be read. It may be damaged or password protected.');
  }
  try {
    if (pdf.numPages !== 1) {
      throw new ImportError(
        `Only single-page PDFs can be imported. This one has ${pdf.numPages} pages.`,
      );
    }
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(
      4,
      Math.max(1, IMPORT_LIMITS.targetLongSide / Math.max(base.width, base.height)),
    );
    const viewport = page.getViewport({ scale });
    const c = document.createElement('canvas');
    c.width = Math.ceil(viewport.width);
    c.height = Math.ceil(viewport.height);
    if (Math.max(c.width, c.height) < DESIGN_LIMITS.minBackgroundSide) {
      throw new ImportError('This PDF page is too small to use as a certificate background.');
    }
    const ctx = c.getContext('2d');
    if (!ctx) throw new ImportError('This browser cannot prepare images.');
    await page.render({ canvasContext: ctx, viewport, background: '#ffffff' }).promise;
    return {
      blob: await encode(c),
      width: c.width,
      height: c.height,
      source: 'pdf',
      fileName: file.name,
    };
  } finally {
    void pdf.destroy();
  }
}

export async function prepareImport(file: File): Promise<PreparedImport> {
  if (file.size === 0) throw new ImportError('This file is empty.');
  if (file.size > IMPORT_LIMITS.maxFileBytes) {
    throw new ImportError('This file is too large. Use a file up to 15 MB.');
  }
  const kind = sniffKind(new Uint8Array(await file.slice(0, 1024).arrayBuffer()));
  if (!kind) throw new ImportError('Upload a PNG, JPEG or single-page PDF certificate design.');
  return kind === 'pdf' ? fromPdf(file) : fromImage(file, kind);
}

/** Orientation follows the image: wider than tall is landscape. */
export const detectOrientation = (width: number, height: number) =>
  width >= height ? ('landscape' as const) : ('portrait' as const);
