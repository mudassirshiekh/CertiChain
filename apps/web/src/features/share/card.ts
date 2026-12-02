import QRCode from 'qrcode';
import { formatDate } from '@/lib/format';
import type { Shareable, ShareOptions } from './lib';

/** QR code of the verification link, as a PNG data URL (generated in the browser). */
export const qrDataUrl = (url: string, width = 512) =>
  QRCode.toDataURL(url, { width, margin: 2, errorCorrectionLevel: 'M' });

const dataUrlToBlob = async (dataUrl: string) => (await fetch(dataUrl)).blob();
export const qrBlob = async (url: string) => dataUrlToBlob(await qrDataUrl(url, 768));

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number) {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else line = test;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = lines[maxLines - 1]!.replace(/.{0,2}$/, '…');
  }
  return lines;
}

/**
 * A shareable summary card (1200x630 PNG), drawn locally. It is NOT a certificate: the original PDF
 * and its blockchain fingerprint are untouched, and the card says so and points to the verification
 * link. Optional personal details appear only when opted in.
 */
export async function renderAchievementCard(s: Shareable, o: ShareOptions): Promise<Blob> {
  const W = 1200;
  const H = 630;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot draw images.');

  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#0f1b3d');
  g.addColorStop(1, '#0b6b6f');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(48, 48, W - 96, H - 96, 24);
  ctx.fill();

  const font = (px: number, weight = 400) =>
    (ctx.font = `${weight} ${px}px system-ui, -apple-system, "Segoe UI", sans-serif`);
  const left = 96;
  const textWidth = 640;

  ctx.fillStyle = '#0b6b6f';
  font(22, 600);
  ctx.fillText('CERTICHAIN · VERIFIED ACHIEVEMENT', left, 120);

  ctx.fillStyle = '#0f1b3d';
  font(52, 700);
  const titleLines = wrap(ctx, s.title, textWidth, 3);
  titleLines.forEach((l, i) => ctx.fillText(l, left, 200 + i * 62));
  let y = 200 + titleLines.length * 62 + 12;

  ctx.fillStyle = '#334155';
  font(30, 500);
  wrap(ctx, `Issued by ${s.institutionName}`, textWidth, 2).forEach((l) => {
    ctx.fillText(l, left, y);
    y += 40;
  });
  font(26, 400);
  ctx.fillStyle = '#64748b';
  ctx.fillText(`Issued ${formatDate(s.issueDate)}`, left, y);
  y += 38;
  if (o.includeName && s.recipientName) {
    ctx.fillText(`Recipient: ${s.recipientName}`, left, y);
    y += 38;
  }
  if (o.includeGrade && s.grade) {
    ctx.fillText(`Grade: ${s.grade}`, left, y);
  }

  const qr = new Image();
  qr.src = await qrDataUrl(s.verifyUrl, 360);
  await qr.decode();
  ctx.drawImage(qr, W - 96 - 340, 130, 340, 340);
  ctx.fillStyle = '#334155';
  font(22, 500);
  ctx.textAlign = 'center';
  ctx.fillText('Scan to verify', W - 96 - 170, 505);
  ctx.textAlign = 'left';

  ctx.fillStyle = '#64748b';
  font(19, 400);
  ctx.fillText(`ID ${s.code}`, left, H - 112);
  wrap(
    ctx,
    'This card is a shareable summary, not the certificate. Verify the original at the link or QR code.',
    W - 192,
    2,
  ).forEach((l, i) => ctx.fillText(l, left, H - 84 + i * 24));

  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Could not create the image.'))),
      'image/png',
    ),
  );
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
