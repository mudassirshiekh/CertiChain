import { screen } from '@testing-library/react';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { mockRegistry } from '@/test/chain-mock';
import { renderApp } from '@/test/render';
import { mockVerifyApi, mockVerifyApiFailure, noPublicRecord } from '@/test/verify-api';
import { VerifyPage } from './VerifyPage';

const CODE = 'CC-ABCD-EFGH-JKMN-PQRS';
const pdfBytes = new TextEncoder().encode('%PDF-1.3 genuine certificate');
const pdfHash = `0x${createHash('sha256').update(pdfBytes).digest('hex')}`;

const renderVerify = (path: string) =>
  renderApp(path, <VerifyPage />, path.startsWith('/verify/') ? '/verify/:code' : '/verify');

describe('public verification', () => {
  it('confirms a registered, active certificate from the QR link', async () => {
    mockRegistry([{ code: CODE, fileHash: pdfHash, issuedAt: 1_780_000_000 }]);
    mockVerifyApi(CODE, pdfHash);
    renderVerify(`/verify/${CODE.toLowerCase()}`);
    expect(await screen.findByText('Registered and not revoked')).toBeInTheDocument();
    expect(screen.getByDisplayValue(CODE)).toBeInTheDocument();
  });

  it('flags revoked and unknown certificates', async () => {
    mockRegistry([
      { code: CODE, fileHash: pdfHash, issuedAt: 1_780_000_000, revokedAt: 1_790_000_000 },
    ]);
    mockVerifyApi(CODE, pdfHash, { status: 'REVOKED' });
    const { unmount } = renderVerify(`/verify/${CODE}`);
    expect(await screen.findByText('This certificate has been revoked')).toBeInTheDocument();
    unmount();

    mockRegistry([]);
    mockVerifyApiFailure(CODE, pdfHash, noPublicRecord);
    renderVerify(`/verify/${CODE}`);
    expect(await screen.findByText('No blockchain record for this ID')).toBeInTheDocument();
  });

  it('validates the ID format without calling the network', async () => {
    const calls = mockRegistry([]);
    const { user } = renderVerify('/verify');
    await user.type(screen.getByRole('textbox', { name: 'Certificate ID' }), 'not-a-code');
    await user.click(screen.getByRole('button', { name: 'Verify' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the ID printed on the certificate');
    expect(calls).toHaveLength(0);
  });

  it('verifies an uploaded PDF locally and detects tampering', async () => {
    mockRegistry([{ code: CODE, fileHash: pdfHash, issuedAt: 1_780_000_000 }]);
    mockVerifyApi(CODE, pdfHash);
    const { user } = renderVerify('/verify');
    await user.click(screen.getByRole('tab', { name: 'PDF file' }));

    await user.upload(
      screen.getByLabelText('Choose certificate PDF'),
      new File([pdfBytes], 'cert.pdf', { type: 'application/pdf' }),
    );
    expect(await screen.findByText('Authentic and unmodified')).toBeInTheDocument();

    const tampered = new TextEncoder().encode('%PDF-1.3 genuine certificatE');
    await user.upload(
      screen.getByLabelText('Choose certificate PDF'),
      new File([tampered], 'edited.pdf', { type: 'application/pdf' }),
    );
    expect(
      await screen.findByText('This file does not match any registered certificate'),
    ).toBeInTheDocument();
  });

  it('warns when a genuine PDF belongs to a different certificate than the one being checked', async () => {
    mockRegistry([
      { code: CODE, fileHash: `0x${'11'.repeat(32)}`, issuedAt: 1_780_000_000 },
      { code: 'CC-ZZZZ-YYYY-XXXX-WWWW', fileHash: pdfHash, issuedAt: 1_780_000_000 },
    ]);
    mockVerifyApi(CODE, `0x${'11'.repeat(32)}`);
    mockVerifyApiFailure('CC-ZZZZ-YYYY-XXXX-WWWW', pdfHash, noPublicRecord);
    const { user } = renderVerify(`/verify/${CODE}`);
    await screen.findByText('Registered and not revoked');
    await user.click(screen.getByRole('tab', { name: 'PDF file' }));
    await user.upload(
      screen.getByLabelText('Choose certificate PDF'),
      new File([pdfBytes], 'cert.pdf', { type: 'application/pdf' }),
    );
    expect(
      await screen.findByText('This PDF belongs to a different certificate'),
    ).toBeInTheDocument();
  });

  it('shows the Demo warning on a PDF check of a sandbox certificate (and not on a real one)', async () => {
    mockRegistry([{ code: CODE, fileHash: pdfHash, issuedAt: 1_780_000_000 }]);
    const answer = (demo: boolean) =>
      mockVerifyApi(CODE, pdfHash, { demo, institutionStanding: demo ? 'DEMO' : 'VERIFIED' });
    answer(true);
    const first = renderVerify('/verify');
    await first.user.click(screen.getByRole('tab', { name: 'PDF file' }));
    await first.user.upload(
      screen.getByLabelText('Choose certificate PDF'),
      new File([pdfBytes], 'cert.pdf', { type: 'application/pdf' }),
    );
    expect(await screen.findByText('Demo record — not a genuine credential')).toBeInTheDocument();
    expect(screen.queryByText('Authentic and unmodified')).not.toBeInTheDocument();
    expect(
      screen.getByText(/Demo record: issued by an unverified sandbox institution/),
    ).toBeInTheDocument();
    first.unmount();

    answer(false);
    const second = renderVerify('/verify');
    await second.user.click(screen.getByRole('tab', { name: 'PDF file' }));
    await second.user.upload(
      screen.getByLabelText('Choose certificate PDF'),
      new File([pdfBytes], 'cert.pdf', { type: 'application/pdf' }),
    );
    expect(await screen.findByText('Authentic and unmodified')).toBeInTheDocument();
    expect(screen.queryByText(/Demo record/)).not.toBeInTheDocument();
  });
});
