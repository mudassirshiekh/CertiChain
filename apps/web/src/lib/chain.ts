import {
  certIdHash,
  getChain,
  keccakUtf8,
  registryDeployments,
  SEPOLIA_CHAIN_ID,
} from '@certichain/shared';

/**
 * Independent, read-only verification against the CertiChain registry contract, straight from
 * the browser. No CertiChain server is involved, so a verifier does not have to trust us.
 * Uses raw JSON-RPC eth_call (no wallet, no private keys, no heavy web3 library).
 */
export interface ChainSettings {
  chainId: number;
  rpcUrl: string;
  registryAddress: string;
  explorerUrl: string | null;
}

export interface OnchainRecord {
  dataHash: string;
  fileHash: string;
  issuerId: string;
  issuedAt: Date;
  revokedAt: Date | null;
}

/**
 * Each variable is named on purpose. Passing `import.meta.env` as an object would copy every
 * build-time `VITE_*` value (including a host's Git metadata) into the public bundle.
 */
function buildEnv(): Record<string, string | undefined> {
  return {
    VITE_CHAIN_ID: import.meta.env.VITE_CHAIN_ID,
    VITE_CHAIN_RPC_URL: import.meta.env.VITE_CHAIN_RPC_URL,
    VITE_REGISTRY_ADDRESS: import.meta.env.VITE_REGISTRY_ADDRESS,
    VITE_EXTRA_REGISTRIES: import.meta.env.VITE_EXTRA_REGISTRIES,
  };
}

export function chainSettings(
  env: Record<string, string | undefined> = buildEnv(),
): ChainSettings | null {
  // Defaults to Sepolia when unset (backward compatible); set VITE_CHAIN_ID=97 for BSC Testnet
  const chainId = Number(env.VITE_CHAIN_ID || SEPOLIA_CHAIN_ID);
  const rpcUrl = env.VITE_CHAIN_RPC_URL;
  const registryAddress = env.VITE_REGISTRY_ADDRESS || registryDeployments[chainId];
  if (!rpcUrl || !registryAddress || !/^0x[0-9a-fA-F]{40}$/.test(registryAddress)) return null;
  return { chainId, rpcUrl, registryAddress, explorerUrl: getChain(chainId)?.explorerUrl ?? null };
}

/**
 * Every registry this site can read: the default (VITE_CHAIN_*) plus optional extras
 * (VITE_EXTRA_REGISTRIES, a JSON array of { chainId, rpcUrl, registryAddress }). The allowlist is
 * fixed at build time: a record's registry reported by the API is only used when it matches an entry
 * here, so a compromised API cannot point a verifier at a registry of its choosing.
 */
export function chainRegistries(
  env: Record<string, string | undefined> = buildEnv(),
): ChainSettings[] {
  const list: ChainSettings[] = [];
  const main = chainSettings(env);
  if (main) list.push(main);
  let extras: unknown;
  try {
    extras = env.VITE_EXTRA_REGISTRIES ? JSON.parse(env.VITE_EXTRA_REGISTRIES) : [];
  } catch {
    extras = [];
  }
  for (const e of Array.isArray(extras) ? extras : []) {
    const { chainId, rpcUrl, registryAddress } = (e ?? {}) as Record<string, unknown>;
    if (
      typeof chainId !== 'number' ||
      typeof rpcUrl !== 'string' ||
      !/^https?:\/\//.test(rpcUrl) ||
      typeof registryAddress !== 'string' ||
      !/^0x[0-9a-fA-F]{40}$/.test(registryAddress)
    ) {
      continue;
    }
    const same = (s: ChainSettings) =>
      s.chainId === chainId && s.registryAddress.toLowerCase() === registryAddress.toLowerCase();
    if (list.some(same)) continue;
    list.push({
      chainId,
      rpcUrl,
      registryAddress,
      explorerUrl: getChain(chainId)?.explorerUrl ?? null,
    });
  }
  return list;
}

/**
 * The settings to read a record from: the registry the API says holds it, if it is on the allowlist;
 * the default registry when the API names none; null when the record is on a registry this site is
 * not configured to read (it must be shown as unverifiable, never checked against another registry).
 */
export function settingsForRegistry(
  registries: ChainSettings[],
  ref: { chainId: number; address: string } | null | undefined,
): ChainSettings | null {
  if (!ref) return registries[0] ?? null;
  return (
    registries.find(
      (s) =>
        s.chainId === ref.chainId && s.registryAddress.toLowerCase() === ref.address.toLowerCase(),
    ) ?? null
  );
}

const selector = (signature: string) => keccakUtf8(signature).slice(0, 10);
const SELECTORS = {
  getCertificate: selector('getCertificate(bytes32)'),
  getCertificateByFileHash: selector('getCertificateByFileHash(bytes32)'),
};

const strip0x = (h: string) => (h.startsWith('0x') ? h.slice(2) : h);
const isBytes32 = (h: string) => /^0x[0-9a-f]{64}$/i.test(h);

/** An RPC node that never answers must end in "could not check", not an endless wait. */
export const RPC_TIMEOUT_MS = 15_000;

async function ethCall(
  settings: ChainSettings,
  data: string,
  signal?: AbortSignal,
): Promise<string> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();
  const timer = setTimeout(cancel, RPC_TIMEOUT_MS);
  try {
    let res: Response;
    try {
      res = await fetch(settings.rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'eth_call',
          params: [{ to: settings.registryAddress, data }, 'latest'],
        }),
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw new Error('Could not reach the blockchain network. Please try again.', { cause: err });
    }
    const body = (await res.json().catch(() => null)) as {
      result?: string;
      error?: { message?: string };
    } | null;
    if (!res.ok || !body || body.error || typeof body.result !== 'string') {
      throw new Error('The blockchain network returned an error. Please try again.');
    }
    return body.result;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

function words(hex: string) {
  const raw = strip0x(hex);
  const out: string[] = [];
  for (let i = 0; i + 64 <= raw.length; i += 64) out.push(raw.slice(i, i + 64));
  return out;
}

function decodeRecord(w: string[]): OnchainRecord | null {
  if (w.length < 5) throw new Error('Unexpected response from the registry contract');
  const issuedAt = Number(BigInt(`0x${w[3]}`));
  if (issuedAt === 0) return null;
  const revokedAt = Number(BigInt(`0x${w[4]}`));
  return {
    dataHash: `0x${w[0]}`,
    fileHash: `0x${w[1]}`,
    issuerId: `0x${w[2]}`,
    issuedAt: new Date(issuedAt * 1000),
    revokedAt: revokedAt ? new Date(revokedAt * 1000) : null,
  };
}

/** Looks up the on-chain record for a certificate ID (e.g. CC-XXXX-XXXX-XXXX-XXXX). */
export async function lookupByCode(settings: ChainSettings, code: string, signal?: AbortSignal) {
  const idHash = certIdHash(code);
  const result = await ethCall(settings, SELECTORS.getCertificate + strip0x(idHash), signal);
  return { certIdHash: idHash, record: decodeRecord(words(result)) };
}

/** Looks up the on-chain record whose registered PDF has exactly this SHA-256 hash. */
export async function lookupByFileHash(
  settings: ChainSettings,
  fileHash: string,
  signal?: AbortSignal,
) {
  if (!isBytes32(fileHash)) throw new Error('Invalid file hash');
  const result = await ethCall(
    settings,
    SELECTORS.getCertificateByFileHash + strip0x(fileHash),
    signal,
  );
  const w = words(result);
  const record = decodeRecord(w.slice(1));
  return { certIdHash: record ? `0x${w[0]}` : null, record };
}

/** SHA-256 of a file, computed locally. The file never leaves the device. */
export async function sha256File(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return `0x${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}
