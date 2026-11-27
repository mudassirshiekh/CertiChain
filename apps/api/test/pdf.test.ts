import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { qrDataUrl, renderCertificatePdf, verifyUrl } from '../src/pdf/render';

const CODE = 'CC-ABCD-EFGH-JKMN-PQRS';

function decodeQr(dataUrl: string): string | null {
  const png = PNG.sync.read(Buffer.from(dataUrl.split(',')[1]!, 'base64'));
  return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data ?? null;
}

describe('certificate PDF', () => {
  it.each(['CLASSIC', 'MODERN', 'MINIMAL'] as const)(
    'renders the %s layout as a landscape A4 PDF',
    async (layout) => {
      const pdf = await renderCertificatePdf({
        code: CODE,
        recipientName: 'José Müller-O’Brien',
        title: 'Bachelor of Science',
        description: 'With honours',
        grade: 'First Class',
        issueDate: new Date('2026-06-30T00:00:00Z'),
        expiryDate: new Date('2030-06-30T00:00:00Z'),
        institution: { name: 'Northfield Institute', logo: null, logoMimeType: null },
        template: {
          layout,
          config: { signatories: [{ name: 'Dr. Ada Lovelace', title: 'Vice Chancellor' }] },
        },
      });
      const raw = pdf.toString('latin1');
      expect(raw.startsWith('%PDF-')).toBe(true);
      expect(raw).toMatch(/MediaBox \[0 0 841\.89\d* 595\.28\d*\]/);
      expect(raw).toContain(`Certificate ${CODE}`); // document title metadata
      expect(raw).toContain('CertiChain'); // creator metadata
    },
  );

  it('rejects invalid template colors', async () => {
    await expect(
      renderCertificatePdf({
        code: CODE,
        recipientName: 'A B',
        title: 'Course',
        description: null,
        grade: null,
        issueDate: new Date(),
        expiryDate: null,
        institution: { name: 'X', logo: null, logoMimeType: null },
        template: { layout: 'MODERN', config: { primaryColor: 'red' } },
      }),
    ).rejects.toThrow();
  });
});

describe('verification QR code', () => {
  it('encodes only the public verification URL with the opaque certificate id', async () => {
    const url = verifyUrl(CODE);
    expect(url).toBe(`http://localhost:5173/verify/${CODE}`);
    const decoded = decodeQr(await qrDataUrl(url));
    expect(decoded).toBe(url);
  });
});
