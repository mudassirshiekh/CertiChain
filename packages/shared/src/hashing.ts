import { sha256 } from '@noble/hashes/sha2.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

/**
 * CertiChain hashing specification (v1). Shared by the API and the browser so anyone can
 * recompute a certificate's fingerprints and compare them with the on-chain record.
 *
 *  certIdHash = keccak256(utf8(code))
 *  issuerId   = keccak256(utf8(institutionId))
 *  dataHash   = sha256(utf8(canonicalJson(CertificateHashInput)))
 *  fileHash   = sha256(pdfBytes)
 *
 * canonicalJson: keys sorted lexicographically, no whitespace, `null` for absent values.
 * The random `salt` prevents anyone from confirming guessed personal details against the chain.
 */
export const HASH_SPEC_VERSION = 1;

export interface CertificateHashInput {
  code: string;
  institutionId: string;
  recipientName: string;
  title: string;
  description: string | null;
  grade: string | null;
  /** YYYY-MM-DD */
  issueDate: string;
  /** YYYY-MM-DD or null */
  expiryDate: string | null;
  /** 64 hex chars */
  salt: string;
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export function canonicalJson(value: Json): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k]!)}`).join(',')}}`;
}

const hex = (bytes: Uint8Array): `0x${string}` => `0x${bytesToHex(bytes)}`;

export const keccakUtf8 = (value: string) => hex(keccak_256(utf8ToBytes(value)));
export const sha256Bytes = (bytes: Uint8Array) => hex(sha256(bytes));

export const certIdHash = (code: string) => keccakUtf8(code);
export const issuerIdHash = (institutionId: string) => keccakUtf8(institutionId);

export function certificateDataPayload(input: CertificateHashInput) {
  return canonicalJson({
    v: HASH_SPEC_VERSION,
    code: input.code,
    institutionId: input.institutionId,
    recipientName: input.recipientName,
    title: input.title,
    description: input.description,
    grade: input.grade,
    issueDate: input.issueDate,
    expiryDate: input.expiryDate,
    salt: input.salt,
  });
}

export const certificateDataHash = (input: CertificateHashInput) =>
  sha256Bytes(utf8ToBytes(certificateDataPayload(input)));
