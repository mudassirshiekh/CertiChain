import type { PublicBadge } from '@certichain/shared';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { qrDataUrl } from '../share/card';
import { BadgeArt } from './BadgeArt';

const toDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

async function loadImage(src: string) {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number) {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else line = test;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = `${lines[maxLines - 1]!.replace(/\s+\S*$/, '')}…`;
  }
  return lines;
}

/**
 * A shareable 1200x1200 PNG of the badge: art, name, issuer, holder (masked), status and a QR code to
 * the public verification page. Revoked or expired badges are stamped as such, never shown as valid.
 */
export async function renderBadgePng(b: PublicBadge, verifyUrl: string): Promise<Blob> {
  let imageSrc: string | null = null;
  if (b.imageUrl) {
    const res = await fetch(b.imageUrl);
    if (res.ok) imageSrc = await toDataUrl(await res.blob());
  }
  const svg = renderToStaticMarkup(
    createElement(BadgeArt, { design: b, size: 520, title: b.name, imageSrc }),
  );
  const art = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  const qr = await loadImage(await qrDataUrl(verifyUrl, 360));

  const W = 1200;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = W;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Your browser cannot create images');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, W);
  ctx.fillStyle = b.color;
  ctx.fillRect(0, 0, W, 14);
  const font = (px: number, weight = 400) =>
    (ctx.font = `${weight} ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`);

  ctx.globalAlpha = b.state === 'active' ? 1 : 0.35;
  ctx.drawImage(art, (W - 520) / 2, 60, 520, 520);
  ctx.globalAlpha = 1;

  ctx.textAlign = 'center';
  ctx.fillStyle = '#0f1b3d';
  font(56, 700);
  wrap(ctx, b.name, 1000, 2).forEach((l, i) => ctx.fillText(l, W / 2, 650 + i * 62));
  ctx.fillStyle = '#334155';
  font(30, 500);
  ctx.fillText(`${b.category} · awarded by ${b.institution.name}`.slice(0, 80), W / 2, 790);
  font(28);
  ctx.fillStyle = '#64748b';
  ctx.fillText(
    `${b.recipientLabel} · ${new Date(b.awardedAt).toLocaleDateString('en-GB', { dateStyle: 'long' })}`,
    W / 2,
    832,
  );

  ctx.textAlign = 'left';
  ctx.drawImage(qr, 90, 880, 230, 230);
  font(26, 600);
  ctx.fillStyle = '#0f1b3d';
  ctx.fillText('Scan to verify', 350, 940);
  font(24);
  ctx.fillStyle = '#475569';
  ctx.fillText(b.verifyId, 350, 984);
  font(21);
  ctx.fillText(verifyUrl.replace(/^https?:\/\//, '').slice(0, 52), 350, 1024);
  font(19);
  ctx.fillStyle = '#64748b';
  ctx.fillText('Off-chain badge record. Not itself recorded on a blockchain.', 350, 1066);

  const unverified = !b.demo && b.institution.verified !== true;
  if (b.state !== 'active' || b.demo || unverified) {
    ctx.save();
    ctx.translate(W / 2, 600);
    ctx.rotate(-0.28);
    ctx.textAlign = 'center';
    ctx.fillStyle = b.state !== 'active' ? 'rgba(185,28,28,0.8)' : 'rgba(180,83,9,0.8)';
    font(110, 800);
    ctx.fillText(
      b.state === 'revoked'
        ? 'REVOKED'
        : b.state === 'expired'
          ? 'EXPIRED'
          : b.demo
            ? 'DEMO'
            : 'UNVERIFIED',
      0,
      0,
    );
    ctx.restore();
  }
  if (b.demo || unverified) {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#b45309';
    font(24, 700);
    ctx.fillText(
      b.demo
        ? 'DEMO: test record from an unverified sandbox institution'
        : 'UNVERIFIED: the institution was not confirmed when this image was made',
      W / 2,
      1150,
    );
  }

  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Image export failed'))),
      'image/png',
    ),
  );
}
