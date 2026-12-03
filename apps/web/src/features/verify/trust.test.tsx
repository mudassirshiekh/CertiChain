import { screen, within } from '@testing-library/react';
import { createHash } from 'node:crypto';
import { delay, http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lookupByCode, chainSettings, RPC_TIMEOUT_MS } from '@/lib/chain';
import { mockRegistry, type FakeRecord } from '@/test/chain-mock';
import { renderApp } from '@/test/render';
import { API, server } from '@/test/server';
import {
  certificateAnswer,
  mockVerifyApi,
  mockVerifyApiFailure,
  noPublicRecord,
} from '@/test/verify-api';
import { VerifyPage } from './VerifyPage';

/**
 * Fail-closed classification, through all three ways in: a QR link, a typed certificate ID and a
 * PDF fingerprint. Registries and the API are simulated.
 */
const CODE = 'CC-ABCD-EFGH-JKMN-PQRS';
const OTHER = 'CC-ZZZZ-YYYY-XXXX-WWWW';
const pdf = new TextEncoder().encode('%PDF-1.3 genuine certificate');
const HASH = `0x${createHash('sha256').update(pdf).digest('hex')}`;
const SANDBOX = {
  chainId: 97,
  rpcUrl: 'http://sandbox-rpc.test/',
  registryAddress: `0x${'9'.repeat(40)}`,
};
const onSandbox = { registry: { chainId: 97, address: SANDBOX.registryAddress } };
const demoAnswer = { ...onSandbox, demo: true, institutionStanding: 'DEMO' };

const record: FakeRecord = { code: CODE, fileHash: HASH, issuedAt: 1_780_000_000 };
const revoked: FakeRecord = { ...record, revokedAt: 1_790_000_000 };

type Entry = 'qr' | 'id' | 'pdf';
const ENTRIES: Entry[] = ['qr', 'id', 'pdf'];

async function open(entry: Entry, bytes: Uint8Array<ArrayBuffer> = pdf) {
  const app = renderApp(
    entry === 'qr' ? `/verify/${CODE}` : '/verify',
    <VerifyPage />,
    '/verify/:code?',
  );
  if (entry === 'id') {
    await app.user.type(screen.getByRole('textbox', { name: 'Certificate ID' }), CODE);
    await app.user.click(screen.getByRole('button', { name: 'Verify' }));
  }
  if (entry === 'pdf') {
    await app.user.click(screen.getByRole('tab', { name: 'PDF file' }));
    await app.user.upload(
      screen.getByLabelText('Choose certificate PDF'),
      new File([bytes], 'cert.pdf', { type: 'application/pdf' }),
    );
  }
  return app;
}

const GENUINE = /^(Registered and not revoked|Authentic and unmodified)$/;
const UNCONFIRMED = /record(, | found, )authenticity not confirmed$/;

function expectNothingGenuine() {
  expect(screen.queryByText(GENUINE)).not.toBeInTheDocument();
  expect(screen.queryByText('Verified institution')).not.toBeInTheDocument();
  expect(screen.queryByText('Active', { exact: true })).not.toBeInTheDocument();
  expect(screen.queryByText(/Authentic file/)).not.toBeInTheDocument();
}

function registries(where: 'main' | 'sandbox', records: FakeRecord[] = [record]) {
  vi.stubEnv('VITE_EXTRA_REGISTRIES', JSON.stringify([SANDBOX]));
  mockRegistry(where === 'main' ? records : []);
  mockRegistry(where === 'sandbox' ? records : [], { rpc: SANDBOX.rpcUrl });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each(ENTRIES)('verification by %s', (entry) => {
  it('shows an active, approved, non-demo certificate as genuine', async () => {
    registries('main');
    mockVerifyApi(CODE, HASH);
    await open(entry);
    expect(await screen.findByText(GENUINE)).toBeInTheDocument();
    expect(screen.getByText('Verified institution')).toBeInTheDocument();
    expect(screen.getByText('Cryptographic integrity')).toBeInTheDocument();
    expect(screen.getByText('Institutional authenticity')).toBeInTheDocument();
    expect(screen.queryByText(/Demo/)).not.toBeInTheDocument();
    // The test registry is on a test chain, and the page says so
    expect(screen.getByRole('note')).toHaveTextContent('Test network: Local Hardhat.');
  });

  it('never shows a demo certificate as genuine', async () => {
    registries('sandbox');
    mockVerifyApi(CODE, HASH, demoAnswer);
    await open(entry);
    expect(await screen.findByText('Demo record — not a genuine credential')).toBeInTheDocument();
    expect(screen.getByText(/Demo record: issued by an unverified/)).toBeInTheDocument();
    expectNothingGenuine();
  });

  it.each([
    ['a gateway error', () => new HttpResponse('Bad gateway', { status: 502 })],
    ['a server crash', () => new HttpResponse('boom', { status: 500 })],
    ['a network failure', () => HttpResponse.error()],
    ['a placeholder page', () => new HttpResponse('<html>waking</html>', { status: 200 })],
    ['an unusable answer', () => HttpResponse.json({ certificate: { demo: false } })],
    ['no public record', noPublicRecord],
  ])('confirms nothing when the backend returns %s', async (_name, answer) => {
    registries('main');
    mockVerifyApiFailure(CODE, HASH, answer);
    await open(entry);
    expect(await screen.findByText(UNCONFIRMED)).toBeInTheDocument();
    expect(screen.getByText(/^Not confirmed:/)).toBeInTheDocument();
    expectNothingGenuine();
  });

  it('warns about a sandbox registry record while the backend is unavailable', async () => {
    registries('sandbox');
    mockVerifyApiFailure(CODE, HASH, () => HttpResponse.error());
    await open(entry);
    expect(await screen.findByText(UNCONFIRMED)).toBeInTheDocument();
    expect(screen.getByText(/Demo warning: this record is on a secondary/)).toBeInTheDocument();
    expectNothingGenuine();
  });

  it('flags a revoked certificate, with and without the backend', async () => {
    registries('main', [revoked]);
    mockVerifyApi(CODE, HASH, { status: 'REVOKED' });
    const first = await open(entry);
    expect(
      await screen.findByText(
        /This certificate has been revoked|Authentic file, but the certificate was revoked/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(GENUINE)).not.toBeInTheDocument();
    expect(screen.queryByText('Verified institution')).not.toBeInTheDocument();
    first.unmount();

    mockVerifyApiFailure(CODE, HASH, () => HttpResponse.error());
    await open(entry);
    expect(
      await screen.findByText(
        /This certificate has been revoked|File matches a revoked blockchain record/,
      ),
    ).toBeInTheDocument();
    expectNothingGenuine();
  });

  it('honours a revocation the blockchain does not show yet', async () => {
    registries('main');
    mockVerifyApi(CODE, HASH, { status: 'REVOKED' });
    await open(entry);
    expect(
      await screen.findByText(/CertiChain reports this certificate as revoked/),
    ).toBeInTheDocument();
    // The file itself may well be authentic; what it certifies is no longer valid
    expect(screen.queryByText(GENUINE)).not.toBeInTheDocument();
    expect(screen.queryByText('Verified institution')).not.toBeInTheDocument();
  });

  it('gives no verdict when no blockchain RPC answers', async () => {
    vi.stubEnv('VITE_EXTRA_REGISTRIES', JSON.stringify([SANDBOX]));
    mockRegistry([], { fail: true });
    mockRegistry([], { fail: true, rpc: SANDBOX.rpcUrl });
    mockVerifyApi(CODE, HASH);
    await open(entry);
    expect(
      await screen.findByText(/Could not check (right now|this file)/, {}, { timeout: 5_000 }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/does not match|No blockchain record/)).not.toBeInTheDocument();
    expectNothingGenuine();
  });

  it.each([
    ['a different registry', onSandbox],
    ['a different certificate', { code: OTHER }],
    ['no registry', { registry: null }],
    ['no institution standing', { institutionStanding: undefined }],
  ])('does not vouch for a record when the backend names %s', async (name, extra) => {
    registries('main');
    mockVerifyApi(CODE, HASH, extra);
    await open(entry);
    // By ID, a named registry is the only one read: the record is simply not there
    const expected =
      entry !== 'pdf' && name === 'a different registry'
        ? 'No blockchain record for this ID'
        : UNCONFIRMED;
    expect(await screen.findByText(expected)).toBeInTheDocument();
    expectNothingGenuine();
  });

  it.each([
    ['a suspended institution', { institutionStanding: 'SUSPENDED' }, /not currently verified/],
    ['an unapproved institution', { institutionStanding: 'PENDING' }, /not currently verified/],
    ['an expired certificate', { status: 'EXPIRED' }, /expired$/],
  ])('keeps integrity apart from authenticity for %s', async (_name, extra, title) => {
    registries('main');
    mockVerifyApi(CODE, HASH, extra);
    await open(entry);
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.getByText(/^(Record found|Passed):/)).toBeInTheDocument();
    expectNothingGenuine();
  });
});

describe('multiple registries without the backend', () => {
  it('finds a sandbox record while the main RPC is down, and keeps the warning', async () => {
    vi.stubEnv('VITE_EXTRA_REGISTRIES', JSON.stringify([SANDBOX]));
    mockRegistry([], { fail: true });
    mockRegistry([record], { rpc: SANDBOX.rpcUrl });
    mockVerifyApiFailure(CODE, HASH, () => HttpResponse.error());
    await open('qr');
    expect(await screen.findByText(UNCONFIRMED, {}, { timeout: 5_000 })).toBeInTheDocument();
    expect(screen.getByText(/Demo warning/)).toBeInTheDocument();
    expectNothingGenuine();
  });

  it('does not call an ID unregistered when one registry could not be read', async () => {
    vi.stubEnv('VITE_EXTRA_REGISTRIES', JSON.stringify([SANDBOX]));
    mockRegistry([]);
    mockRegistry([], { fail: true, rpc: SANDBOX.rpcUrl });
    mockVerifyApiFailure(CODE, HASH, () => HttpResponse.error());
    await open('qr');
    expect(
      await screen.findByText('Could not check right now', {}, { timeout: 5_000 }),
    ).toBeInTheDocument();
    expect(screen.queryByText('No blockchain record for this ID')).not.toBeInTheDocument();
  });
});

describe('tampered files and slow answers', () => {
  it('rejects a tampered PDF whatever the backend would say', async () => {
    registries('main');
    mockVerifyApi(CODE, HASH);
    await open('pdf', new TextEncoder().encode('%PDF-1.3 genuine certificatE'));
    expect(
      await screen.findByText('This file does not match any registered certificate'),
    ).toBeInTheDocument();
    expectNothingGenuine();
  });

  it('shows a PDF match as unconfirmed while the backend has not answered', async () => {
    registries('main');
    mockVerifyApiFailure(CODE, HASH, async () => {
      await delay('infinite');
      return HttpResponse.json(certificateAnswer(CODE));
    });
    await open('pdf');
    expect(
      await screen.findByText('File matches a blockchain record, checking authenticity…'),
    ).toBeInTheDocument();
    expectNothingGenuine();
  });

  it('recovers to genuine only after a successful retry', async () => {
    registries('main');
    mockVerifyApiFailure(CODE, HASH, () => HttpResponse.error());
    const app = await open('pdf');
    expect(await screen.findByText(UNCONFIRMED)).toBeInTheDocument();
    server.use(
      http.get(API(`/api/public/verify/files/${HASH}`), () =>
        HttpResponse.json(certificateAnswer(CODE)),
      ),
    );
    const banner = screen.getByText(/Only the blockchain can be read/).parentElement!;
    await app.user.click(within(banner).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Authentic and unmodified')).toBeInTheDocument();
  });

  it('gives up on a registry that never answers', async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          );
        }),
    );
    const read = lookupByCode(chainSettings()!, CODE);
    const outcome = expect(read).rejects.toThrow('Could not reach the blockchain network');
    await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS);
    await outcome;
  });
});
