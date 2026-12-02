import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { formatWei, gasFee, hashDifference, parseDecimal, sha256Text } from './lib';

describe('lab helpers', () => {
  it('hashes with the real SHA-256 (matches a reference implementation)', async () => {
    for (const text of ['', 'abc', 'Ada Lovelace · Distinction', '日本語']) {
      expect(await sha256Text(text)).toBe(createHash('sha256').update(text).digest('hex'));
    }
    expect(await sha256Text('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('shows the avalanche effect: one character changes about half of the bits', async () => {
    const d = hashDifference(await sha256Text('Ada'), await sha256Text('Adb'));
    expect(d.totalBits).toBe(256);
    expect(d.bits).toBeGreaterThan(80);
    expect(hashDifference('ab', 'ab').bits).toBe(0);
    expect(hashDifference('0', 'f')).toMatchObject({ chars: 1, bits: 4 });
  });

  it('computes fees exactly, using the measured demo numbers', () => {
    // 155,333 gas at 1 gwei = 0.000155333 BNB (the real single issuance on BSC Testnet)
    expect(gasFee('155333', '1')?.native).toBe('0.000155333');
    expect(gasFee('42430', '1')?.native).toBe('0.00004243');
    expect(gasFee('21000', '0.1')?.native).toBe('0.0000021');
    expect(gasFee('abc', '1')).toBeNull();
    expect(gasFee('100', '-1')).toBeNull();
    expect(gasFee('100', '1.0000000001')).toBeNull(); // finer than 1 wei
    expect(parseDecimal('1.5', 9)).toBe(1_500_000_000n);
    expect(formatWei(0n)).toBe('0');
    expect(formatWei(10n ** 18n)).toBe('1');
  });
});
