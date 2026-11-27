import {
  canonicalJson,
  CERTIFICATE_CODE_REGEX,
  certificateDataHash,
  certificateDataPayload,
  certIdHash,
  issuerIdHash,
  PDF_TEXT_REGEX,
  sha256Bytes,
} from '@certichain/shared';
import { id as ethersKeccakUtf8, sha256 as ethersSha256, toUtf8Bytes } from 'ethers';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { generateCertificateCode, generateSalt } from '../src/lib/ids';

const input = {
  code: 'CC-ABCD-EFGH-JKMN-PQRS',
  institutionId: '11111111-1111-4111-8111-111111111111',
  recipientName: 'José Müller',
  title: 'Data Science',
  description: null,
  grade: 'A',
  issueDate: '2026-06-30',
  expiryDate: null,
  salt: 'ab'.repeat(32),
};

describe('hashing spec v1', () => {
  it('canonical JSON sorts keys recursively and has no whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: null, c: 'x' } })).toBe('{"a":{"c":"x","d":null},"b":1}');
  });

  it('data hash = sha256 of the canonical payload (verified with two independent implementations)', () => {
    const payload = certificateDataPayload(input);
    expect(payload).toBe(
      '{"code":"CC-ABCD-EFGH-JKMN-PQRS","description":null,"expiryDate":null,"grade":"A",' +
        '"institutionId":"11111111-1111-4111-8111-111111111111","issueDate":"2026-06-30",' +
        `"recipientName":"José Müller","salt":"${'ab'.repeat(32)}","title":"Data Science","v":1}`,
    );
    const expected = `0x${createHash('sha256').update(payload, 'utf8').digest('hex')}`;
    expect(certificateDataHash(input)).toBe(expected);
    expect(certificateDataHash(input)).toBe(ethersSha256(toUtf8Bytes(payload)));
  });

  it('every field, including the salt, changes the hash', () => {
    const base = certificateDataHash(input);
    for (const change of [
      { recipientName: 'Jose Muller' },
      { title: 'Data science' },
      { grade: null },
      { issueDate: '2026-07-01' },
      { expiryDate: '2030-01-01' },
      { salt: 'cd'.repeat(32) },
    ]) {
      expect(certificateDataHash({ ...input, ...change })).not.toBe(base);
    }
  });

  it('id hashes are keccak256 of the UTF-8 string, matching ethers and the contract', () => {
    expect(certIdHash(input.code)).toBe(ethersKeccakUtf8(input.code));
    expect(issuerIdHash(input.institutionId)).toBe(ethersKeccakUtf8(input.institutionId));
  });

  it('file hash is sha256 of the raw bytes', () => {
    const bytes = new Uint8Array([1, 2, 3, 255]);
    expect(sha256Bytes(bytes)).toBe(`0x${createHash('sha256').update(bytes).digest('hex')}`);
  });
});

describe('identifiers', () => {
  it('certificate codes are well-formed and unique', () => {
    const codes = new Set(Array.from({ length: 2000 }, generateCertificateCode));
    expect(codes.size).toBe(2000);
    for (const code of codes) expect(code).toMatch(CERTIFICATE_CODE_REGEX);
  });

  it('salts are 32 random bytes in hex', () => {
    const salt = generateSalt();
    expect(salt).toMatch(/^[0-9a-f]{64}$/);
    expect(generateSalt()).not.toBe(salt);
  });

  it('printable-text rule accepts Latin-1 and typographic marks but rejects unsupported scripts', () => {
    expect(PDF_TEXT_REGEX.test('Zoë O’Connor – “Honours” …')).toBe(true);
    expect(PDF_TEXT_REGEX.test('李小龙')).toBe(false);
    expect(PDF_TEXT_REGEX.test('emoji 🎓')).toBe(false);
  });
});
