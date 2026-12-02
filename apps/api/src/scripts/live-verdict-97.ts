/**
/**
 * Read-only: runs the real verification path (the one behind the employer portal) for certificates
 * recorded on the BSC Testnet registry using the official testnet RPC. Keys are THROWAWAY randoms the
 * loader insists on; no transaction is ever built or sent. Usage: node --import tsx
 * src/scripts/live-verdict-97.ts CC-XXXX-...
 */
import './live-env-97';

const { verifyBatch } = await import('../modules/employer/employer.service');
const { prisma } = await import('../db/prisma');
const codes = process.argv.slice(2);
const res = await verifyBatch({ items: codes.map((code) => ({ code })) } as never);
for (const r of res.results) {
  console.log(
    r.inputCode,
    '->',
    r.status,
    '| verdict',
    r.analysis?.verdict,
    '|',
    (r.analysis?.checks ?? []).map((c) => `${c.id}:${c.status}`).join(' '),
  );
}
await prisma.$disconnect();
