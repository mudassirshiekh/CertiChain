import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { mockRegistry } from '@/test/chain-mock';
import { ApiError, buildUrl } from './api';
import { chainSettings, lookupByCode, lookupByFileHash, sha256File } from './chain';
import { formatDate, shortHash } from './format';
import { safeNext } from './labels';

const settings = chainSettings()!;
const CODE = 'CC-ABCD-EFGH-JKMN-PQRS';
const FILE_HASH = `0x${'cd'.repeat(32)}`;

describe('chain verification client', () => {
  it('is disabled when no RPC or registry is configured', () => {
    expect(chainSettings({ VITE_CHAIN_ID: '11155111' })).toBeNull();
    expect(
      chainSettings({ VITE_CHAIN_RPC_URL: 'http://x', VITE_REGISTRY_ADDRESS: 'not-an-address' }),
    ).toBeNull();
    expect(settings).toMatchObject({ chainId: 31337, rpcUrl: 'http://rpc.test/' });
  });

  it('resolves explorer links per chain, including BSC Testnet', () => {
    const base = {
      VITE_CHAIN_RPC_URL: 'http://rpc.test/',
      VITE_REGISTRY_ADDRESS: '0x5fbdb2315678afecb367f032d93f642f64180aa3',
    };
    expect(chainSettings({ ...base, VITE_CHAIN_ID: '97' })).toMatchObject({
      chainId: 97,
      explorerUrl: 'https://testnet.bscscan.com',
    });
    expect(chainSettings({ ...base, VITE_CHAIN_ID: '11155111' })?.explorerUrl).toBe(
      'https://sepolia.etherscan.io',
    );
    expect(chainSettings({ ...base, VITE_CHAIN_ID: '31337' })?.explorerUrl).toBeNull();
    // Unset chain id keeps the previous default (Sepolia)
    expect(chainSettings(base)?.chainId).toBe(11155111);
  });

  it('decodes an active and a revoked record, and a missing one', async () => {
    mockRegistry([{ code: CODE, fileHash: FILE_HASH, issuedAt: 1_780_000_000 }]);
    const found = await lookupByCode(settings, CODE);
    expect(found.record).toMatchObject({ fileHash: FILE_HASH, revokedAt: null });
    expect(found.record?.issuedAt.getTime()).toBe(1_780_000_000_000);
    expect((await lookupByCode(settings, 'CC-ZZZZ-ZZZZ-ZZZZ-ZZZZ')).record).toBeNull();

    mockRegistry([
      { code: CODE, fileHash: FILE_HASH, issuedAt: 1_780_000_000, revokedAt: 1_790_000_000 },
    ]);
    expect((await lookupByCode(settings, CODE)).record?.revokedAt?.getTime()).toBe(
      1_790_000_000_000,
    );
  });

  it('looks up by file hash and returns the certificate id hash', async () => {
    mockRegistry([{ code: CODE, fileHash: FILE_HASH, issuedAt: 1_780_000_000 }]);
    const res = await lookupByFileHash(settings, FILE_HASH);
    expect(res.record).not.toBeNull();
    expect(res.certIdHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect((await lookupByFileHash(settings, `0x${'00'.repeat(31)}01`)).certIdHash).toBeNull();
    await expect(lookupByFileHash(settings, 'nope')).rejects.toThrow('Invalid file hash');
  });

  it('surfaces RPC errors as a friendly message', async () => {
    mockRegistry([], { fail: true });
    await expect(lookupByCode(settings, CODE)).rejects.toThrow(
      /blockchain network returned an error/,
    );
  });

  it('hashes files locally with SHA-256', async () => {
    const bytes = new TextEncoder().encode('%PDF-1.3 hello');
    const expected = `0x${createHash('sha256').update(bytes).digest('hex')}`;
    expect(await sha256File(new Blob([bytes]))).toBe(expected);
  });
});

describe('helpers', () => {
  it('only allows same-site relative redirects', () => {
    expect(safeNext('/certificates?status=ISSUED')).toBe('/certificates?status=ISSUED');
    for (const bad of ['//evil.example', 'https://evil.example', '/\\evil.example', null, '']) {
      expect(safeNext(bad)).toBeNull();
    }
  });

  it('builds URLs without empty query values', () => {
    expect(
      buildUrl('/api/certificates', { page: 2, search: '', status: undefined, sort: 'createdAt' }),
    ).toBe('http://api.test/api/certificates?page=2&sort=createdAt');
  });

  it('exposes field-level validation issues from API errors', () => {
    const err = new ApiError(400, 'VALIDATION_ERROR', 'Some fields are invalid', [
      { path: 'email', message: 'Enter a valid email address' },
      'garbage',
    ]);
    expect(err.fieldIssues).toEqual([{ path: 'email', message: 'Enter a valid email address' }]);
  });

  it('formats calendar dates without time-zone drift', () => {
    expect(formatDate('2026-01-01')).toBe('1 Jan 2026');
    expect(formatDate(null)).toBe('—');
    expect(shortHash(`0x${'ab'.repeat(32)}`)).toBe('0xababab…abab');
  });
});

describe('timestamps and audit labels', () => {
  it('shows every moment in UTC, whatever the viewer time zone is', async () => {
    const { formatDateTime } = await import('./format');
    expect(formatDateTime('2026-11-30T19:47:30.410Z')).toBe('30 Nov 2026, 19:47 UTC');
  });
  it('gives every audit action a readable label', async () => {
    const { actionLabel } = await import('@/features/activity/describe');
    expect(actionLabel('WALLET_PERMISSION_REQUESTED')).toBe('Requested wallet authorisation');
    expect(actionLabel('SOME_NEW_ACTION')).toBe('Some new action');
  });
});
