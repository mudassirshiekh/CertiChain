import { certIdHash, keccakUtf8, registryDeployments, SEPOLIA_CHAIN_ID } from '@certichain/shared';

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

const EXPLORERS: Record<number, string> = {
  [SEPOLIA_CHAIN_ID]: 'https://sepolia.etherscan.io',
  1: 'https://etherscan.io',
};

export function chainSettings(
  env: Record<string, string | undefined> = import.meta.env,
): ChainSettings | null {
  const chainId = Number(env.VITE_CHAIN_ID || SEPOLIA_CHAIN_ID);
  const rpcUrl = env.VITE_CHAIN_RPC_URL;
  const registryAddress = env.VITE_REGISTRY_ADDRESS || registryDeployments[chainId];
  if (!rpcUrl || !registryAddress || !/^0x[0-9a-fA-F]{40}$/.test(registryAddress)) return null;
  return { chainId, rpcUrl, registryAddress, explorerUrl: EXPLORERS[chainId] ?? null };
}

const selector = (signature: string) => keccakUtf8(signature).slice(0, 10);
const SELECTORS = {
  getCertificate: selector('getCertificate(bytes32)'),
  getCertificateByFileHash: selector('getCertificateByFileHash(bytes32)'),
};

const strip0x = (h: string) => (h.startsWith('0x') ? h.slice(2) : h);
const isBytes32 = (h: string) => /^0x[0-9a-f]{64}$/i.test(h);

async function ethCall(
  settings: ChainSettings,
  data: string,
  signal?: AbortSignal,
): Promise<string> {
  let res: Response;
  try {
    res = await fetch(settings.rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_call',
        params: [{ to: settings.registryAddress, data }, 'latest'],
      }),
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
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
