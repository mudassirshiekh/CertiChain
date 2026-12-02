import { certIdHash, keccakUtf8 } from '@certichain/shared';
import { http, HttpResponse } from 'msw';
import { server } from './server';

const RPC = 'http://rpc.test/';
const word = (hex: string) => hex.replace(/^0x/, '').padStart(64, '0');
const num = (n: number) => n.toString(16).padStart(64, '0');
const SEL_ID = keccakUtf8('getCertificate(bytes32)').slice(2, 10);
const SEL_FILE = keccakUtf8('getCertificateByFileHash(bytes32)').slice(2, 10);

export interface FakeRecord {
  code: string;
  fileHash: string;
  issuedAt: number;
  revokedAt?: number;
}

/**
 * Simulates the registry contract's eth_call responses (ABI-encoded) for the given records.
 * Lets UI tests exercise the real decoding code in src/lib/chain.ts.
 */
export function mockRegistry(records: FakeRecord[], opts: { fail?: boolean; rpc?: string } = {}) {
  const calls: string[] = [];
  server.use(
    http.post(opts.rpc ?? RPC, async ({ request }) => {
      const body = (await request.json()) as { params: [{ data: string }] };
      const data = body.params[0].data.replace(/^0x/, '');
      calls.push(data);
      if (opts.fail)
        return HttpResponse.json({
          jsonrpc: '2.0',
          id: 1,
          error: { code: -32000, message: 'boom' },
        });
      const selector = data.slice(0, 8);
      const arg = `0x${data.slice(8)}`;
      const encode = (r?: FakeRecord) =>
        r
          ? word(`0x${'aa'.repeat(32)}`) +
            word(r.fileHash) +
            word(`0x${'bb'.repeat(32)}`) +
            num(r.issuedAt) +
            num(r.revokedAt ?? 0)
          : '0'.repeat(64 * 5);
      let result: string;
      if (selector === SEL_ID) {
        result = encode(records.find((r) => certIdHash(r.code) === arg.toLowerCase()));
      } else if (selector === SEL_FILE) {
        const r = records.find((x) => x.fileHash.toLowerCase() === arg.toLowerCase());
        result = (r ? word(certIdHash(r.code)) : '0'.repeat(64)) + encode(r);
      } else {
        return HttpResponse.json({
          jsonrpc: '2.0',
          id: 1,
          error: { code: -32601, message: 'unknown' },
        });
      }
      return HttpResponse.json({ jsonrpc: '2.0', id: 1, result: `0x${result}` });
    }),
  );
  return calls;
}
