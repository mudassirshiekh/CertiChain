/** Pure helpers for the Blockchain Lab. Hashing is the browser's real Web Crypto SHA-256. */

const bytesToHex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

/** Real SHA-256 of UTF-8 text, as lowercase hex (no 0x prefix). */
export async function sha256Text(text: string): Promise<string> {
  return bytesToHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

/** How many hex characters and bits differ between two equal-length hex hashes. */
export function hashDifference(a: string, b: string) {
  let chars = 0;
  let bits = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) chars++;
    let x = parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16);
    while (x) {
      bits += x & 1;
      x >>= 1;
    }
  }
  return { chars, bits, totalChars: a.length, totalBits: a.length * 4 };
}

/** Decimal string (e.g. "1.5") times 10^decimals as an exact bigint; null if not a plain number. */
export function parseDecimal(value: string, decimals: number): bigint | null {
  const v = value.trim();
  if (!/^\d+(\.\d+)?$/.test(v)) return null;
  const [whole, frac = ''] = v.split('.');
  if (frac.length > decimals) return null;
  return BigInt(whole! + frac.padEnd(decimals, '0'));
}

/** Exact decimal text of a wei amount (18 decimals), trailing zeros trimmed. */
export function formatWei(wei: bigint): string {
  const s = wei.toString().padStart(19, '0');
  const whole = s.slice(0, -18);
  const frac = s.slice(-18).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

/** Network fee = gas used x gas price, computed exactly (no floating point). */
export function gasFee(gasUsed: string, gasPriceGwei: string) {
  const gas = /^\d+$/.test(gasUsed.trim()) ? BigInt(gasUsed.trim()) : null;
  const priceWei = parseDecimal(gasPriceGwei, 9);
  if (gas === null || priceWei === null) return null;
  const wei = gas * priceWei;
  return { wei, native: formatWei(wei) };
}
