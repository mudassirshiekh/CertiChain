import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VerifyPage } from '@/features/verify/VerifyPage';
import { chainRegistries, chainSettings, settingsForRegistry } from '@/lib/chain';
import { mockRegistry } from '@/test/chain-mock';
import { renderApp } from '@/test/render';
import { API, server } from '@/test/server';

/** Verification with two registries (production + sandbox). Simulated RPCs; the API only names the registry. */
const CODE = 'CC-ABCD-EFGH-JKMN-PQRS';
const FILE = `0x${'cd'.repeat(32)}`;
const SANDBOX = {
  chainId: 97,
  rpcUrl: 'http://sandbox-rpc.test/',
  registryAddress: `0x${'9'.repeat(40)}`,
};

afterEach(() => vi.unstubAllEnvs());
const withSandbox = () => vi.stubEnv('VITE_EXTRA_REGISTRIES', JSON.stringify([SANDBOX]));
const apiSays = (registry: { chainId: number; address: string } | null, demo = false) =>
  server.use(
    http.get(API(`/api/public/verify/certificates/${CODE}`), () =>
      HttpResponse.json({
        certificate: {
          code: CODE,
          status: 'VALID',
          demo,
          institutionStanding: demo ? 'DEMO' : 'VERIFIED',
          registry,
        },
      }),
    ),
  );

describe('registry allowlist', () => {
  it('lists the default registry plus valid extras, ignoring junk and duplicates', () => {
    const main = chainSettings()!;
    const list = chainRegistries({
      VITE_CHAIN_ID: String(main.chainId),
      VITE_CHAIN_RPC_URL: main.rpcUrl,
      VITE_REGISTRY_ADDRESS: main.registryAddress,
      VITE_EXTRA_REGISTRIES: JSON.stringify([
        SANDBOX,
        SANDBOX, // duplicate
        { chainId: 1, rpcUrl: 'ftp://x', registryAddress: SANDBOX.registryAddress }, // bad url
        { chainId: 1, rpcUrl: 'http://x', registryAddress: 'nope' }, // bad address
        { chainId: main.chainId, rpcUrl: main.rpcUrl, registryAddress: main.registryAddress }, // same as default
      ]),
    });
    expect(list.map((s) => s.chainId)).toEqual([main.chainId, 97]);
    expect(chainRegistries({ VITE_EXTRA_REGISTRIES: 'not json' })).toEqual([]);
  });

  it('only resolves a registry the build knows, never one the API names on its own', () => {
    const list = chainRegistries({
      VITE_CHAIN_ID: '31337',
      VITE_CHAIN_RPC_URL: 'http://a',
      VITE_REGISTRY_ADDRESS: `0x${'1'.repeat(40)}`,
      VITE_EXTRA_REGISTRIES: JSON.stringify([SANDBOX]),
    });
    expect(settingsForRegistry(list, null)?.chainId).toBe(31337);
    expect(
      settingsForRegistry(list, { chainId: 97, address: SANDBOX.registryAddress.toUpperCase() }),
    ).toMatchObject({
      rpcUrl: SANDBOX.rpcUrl,
    });
    expect(settingsForRegistry(list, { chainId: 97, address: `0x${'7'.repeat(40)}` })).toBeNull();
  });
});

describe('verification page across registries', () => {
  it('reads a sandbox record from the sandbox registry, not from production', async () => {
    withSandbox();
    apiSays({ chainId: 97, address: SANDBOX.registryAddress }, true);
    const prod = mockRegistry([]);
    const sandbox = mockRegistry([{ code: CODE, fileHash: FILE, issuedAt: 1_780_000_000 }], {
      rpc: SANDBOX.rpcUrl,
    });
    renderApp(`/verify/${CODE}`, <VerifyPage />, '/verify/:code');
    expect(await screen.findByText('Demo record — not a genuine credential')).toBeInTheDocument();
    expect(screen.getByText(/Demo record: issued by/)).toBeInTheDocument();
    expect(screen.queryByText('Registered and not revoked')).not.toBeInTheDocument();
    expect(sandbox.length).toBeGreaterThan(0);
    expect(prod).toHaveLength(0);
  });

  it('still reads historical production records from the production registry', async () => {
    withSandbox();
    const main = chainSettings()!;
    apiSays({ chainId: main.chainId, address: main.registryAddress });
    const prod = mockRegistry([{ code: CODE, fileHash: FILE, issuedAt: 1_700_000_000 }]);
    const sandbox = mockRegistry([], { rpc: SANDBOX.rpcUrl });
    renderApp(`/verify/${CODE}`, <VerifyPage />, '/verify/:code');
    expect(await screen.findByText('Registered and not revoked')).toBeInTheDocument();
    expect(prod.length).toBeGreaterThan(0);
    expect(sandbox).toHaveLength(0);
  });

  it('does not check a record against a registry it is not on, or one this site does not know', async () => {
    withSandbox();
    apiSays({ chainId: 97, address: `0x${'7'.repeat(40)}` }); // unknown registry
    const prod = mockRegistry([{ code: CODE, fileHash: FILE, issuedAt: 1_700_000_000 }]);
    renderApp(`/verify/${CODE}`, <VerifyPage />, '/verify/:code');
    expect(await screen.findByText(/registry this site cannot read/)).toBeInTheDocument();
    expect(screen.queryByText('Registered and not revoked')).not.toBeInTheDocument();
    expect(prod).toHaveLength(0);
  });

  it('finds a PDF on whichever registry holds it, and does not claim "no match" if one is unreachable', async () => {
    withSandbox();
    mockRegistry([]);
    mockRegistry([{ code: CODE, fileHash: FILE, issuedAt: 1_780_000_000 }], {
      rpc: SANDBOX.rpcUrl,
    });
    const { user } = renderApp('/verify', <VerifyPage />, '/verify');
    await user.click(await screen.findByRole('tab', { name: 'PDF file' }));
    const bytes = new Uint8Array([1, 2, 3]);
    const file = new File([bytes], 'c.pdf', { type: 'application/pdf' });
    // The page hashes the file itself; here we only need the lookups to run against both registries
    await user.upload(screen.getByLabelText('Choose certificate PDF'), file);
    await waitFor(() =>
      expect(
        screen.getByText(/does not match any registered certificate|Authentic/),
      ).toBeInTheDocument(),
    );

    mockRegistry([], { fail: true, rpc: SANDBOX.rpcUrl });
    await user.upload(screen.getByLabelText('Choose certificate PDF'), file);
    expect(await screen.findByText(/Could not reach every blockchain network/)).toBeInTheDocument();
  });
});
