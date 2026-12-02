import { getRegistryReader } from './registry-reader';

let cached: { at: number; ok: boolean } | null = null;

/** Read-only liveness of the configured RPC: one eth_blockNumber with a 2 s limit, cached for 10 s. */
export async function rpcReachable(): Promise<boolean | null> {
  const reader = getRegistryReader();
  if (!reader) return null;
  if (cached && Date.now() - cached.at < 10_000) return cached.ok;
  let ok: boolean;
  try {
    await Promise.race([
      reader.provider.getBlockNumber(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000)),
    ]);
    ok = true;
  } catch {
    ok = false;
  }
  cached = { at: Date.now(), ok };
  return ok;
}
