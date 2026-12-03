import {
  WALLET_PERMISSION_ISSUE,
  WALLET_PERMISSION_REVOKE,
  explorerAddressUrl,
  getChain,
  sha256Bytes,
  type PublicInstitutionLookup,
  type PublicInstitutionProfile,
  type PublicInstitutionStanding,
  type PublicInstitutionWallet,
} from '@certichain/shared';
import type { Request } from 'express';
import { getRegistryContext } from '../../blockchain/registries';
import { prisma, type Db } from '../../db/prisma';
import { badRequest, notFound } from '../../lib/errors';
import { recordAudit } from '../audit/audit.service';

const MAX_WALLETS = 20;
const CHAIN_TIMEOUT_MS = 8000;
export const MAX_LOGO_BYTES = 200 * 1024;

const names = (bits: number) => [
  ...(bits & WALLET_PERMISSION_ISSUE ? ['ISSUE'] : []),
  ...(bits & WALLET_PERMISSION_REVOKE ? ['REVOKE'] : []),
];

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('timeout')), CHAIN_TIMEOUT_MS).unref(),
    ),
  ]);
}

/** A profile is visible only after the admin opted in; rejected institutions are never shown. */
const publicWhere = (slug: string) =>
  ({ slug, publicProfileEnabled: true, status: { not: 'REJECTED' } }) as const;

/** Explicit standing, never inferred from anything but the platform's own status and the mirrored suspension. */
export function standingOf(inst: {
  isDemo: boolean;
  status: string;
  onchainSuspended: boolean;
}): PublicInstitutionStanding {
  if (inst.isDemo) return 'DEMO';
  if (inst.status === 'APPROVED' && !inst.onchainSuspended) return 'VERIFIED';
  if (inst.status === 'SUSPENDED' || inst.onchainSuspended) return 'SUSPENDED';
  return 'PENDING';
}

export async function getPublicInstitutionProfile(slug: string): Promise<PublicInstitutionProfile> {
  const inst = await prisma.institution.findFirst({
    where: publicWhere(slug),
    select: {
      id: true,
      slug: true,
      name: true,
      description: true,
      website: true,
      logoMimeType: true,
      status: true,
      isDemo: true,
      onchainSuspended: true,
      onchainIssuerId: true,
      registryTarget: true,
    },
  });
  if (!inst) throw notFound('Institution profile not found');

  const today = new Date(new Date().toISOString().slice(0, 10));
  const [issued, anchored, active, revoked, permissions] = await Promise.all([
    prisma.certificate.count({
      where: { institutionId: inst.id, status: { in: ['ISSUED', 'REVOKED'] } },
    }),
    prisma.certificate.count({ where: { institutionId: inst.id, anchoredAt: { not: null } } }),
    prisma.certificate.count({
      where: {
        institutionId: inst.id,
        status: 'ISSUED',
        OR: [{ expiryDate: null }, { expiryDate: { gte: today } }],
      },
    }),
    prisma.certificate.count({ where: { institutionId: inst.id, status: 'REVOKED' } }),
    // Only wallets whose grant the platform confirmed; addresses only, never users or emails
    prisma.walletPermission.findMany({
      where: { institutionId: inst.id, status: 'ACTIVE' },
      orderBy: { confirmedAt: 'asc' },
      take: MAX_WALLETS,
      select: { address: true, permissions: true, confirmedAt: true, txHash: true },
    }),
  ]);

  const standing = standingOf(inst);

  let registry: PublicInstitutionProfile['registry'] = null;
  let evidence: PublicInstitutionProfile['evidence'] = 'unavailable';
  let wallets: PublicInstitutionWallet[] = permissions.map((p) => ({
    address: p.address,
    permissions: names(p.permissions),
    confirmedAt: p.confirmedAt?.toISOString() ?? null,
    onChain: null,
    txHash: p.txHash,
    explorerUrl: null,
  }));

  try {
    const ctx = await getRegistryContext(inst.registryTarget);
    const chainId = ctx.chainId;
    registry = {
      network: getChain(chainId)?.name ?? null,
      chainId,
      address: ctx.registryAddress.toLowerCase(),
      issuerId: inst.onchainIssuerId,
      explorerUrl: explorerAddressUrl(chainId, ctx.registryAddress),
      suspendedOnChain: null,
    };
    wallets = wallets.map((w) => ({ ...w, explorerUrl: explorerAddressUrl(chainId, w.address) }));
    const reads = await Promise.allSettled([
      withTimeout(ctx.reader.isIssuerSuspended(inst.onchainIssuerId)),
      ...wallets.map((w) =>
        withTimeout(
          Promise.all([
            ctx.reader.walletAuthorization(w.address),
            ctx.reader.findAuthorizationTransaction(w.address),
          ]),
        ),
      ),
    ]);
    const [suspended, ...rest] = reads;
    if (suspended!.status === 'fulfilled') registry.suspendedOnChain = suspended!.value;
    wallets = wallets.map((w, i) => {
      const r = rest[i]!;
      if (r.status !== 'fulfilled') return w;
      const [auth, tx] = r.value;
      const txHash = tx?.txHash ?? w.txHash;
      return {
        ...w,
        // Matches only this institution's own issuer id; another issuer's grant never counts
        onChain:
          auth.issuerId.toLowerCase() === inst.onchainIssuerId.toLowerCase() &&
          auth.permissions > 0,
        txHash,
        explorerUrl: explorerAddressUrl(chainId, w.address),
      };
    });
    evidence = reads.every((r) => r.status === 'fulfilled') ? 'checked' : 'unavailable';
  } catch {
    // Registry not configured or unreachable: show what the database records, labelled unverified
  }

  return {
    slug: inst.slug,
    name: inst.name,
    hasLogo: inst.logoMimeType !== null,
    description: inst.description,
    website: inst.website,
    standing,
    demo: inst.isDemo,
    records: { issued, anchored, active, revoked },
    registry,
    wallets,
    evidence,
  };
}

export async function getPublicInstitutionLogo(slug: string) {
  const inst = await prisma.institution.findFirst({
    where: publicWhere(slug),
    select: { logo: true, logoMimeType: true },
  });
  if (!inst?.logo || !inst.logoMimeType) throw notFound('Logo not found');
  return { bytes: Buffer.from(inst.logo), mime: inst.logoMimeType };
}

/** Scoped search: reveals nothing beyond whether this exact public ID belongs to this institution. */
export async function lookupInstitutionCertificate(
  slug: string,
  code: string,
): Promise<PublicInstitutionLookup> {
  const inst = await prisma.institution.findFirst({
    where: publicWhere(slug),
    select: { id: true },
  });
  if (!inst) throw notFound('Institution profile not found');
  const row = await prisma.certificate.findFirst({
    where: { code, institutionId: inst.id, status: { in: ['ISSUED', 'REVOKED'] } },
    select: { code: true },
  });
  return { match: row !== null, code };
}

// ── Logo management (institution admin) ──

function sniffImage(buf: Buffer): 'image/png' | 'image/jpeg' | null {
  if (buf.length > 8 && buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') {
    return 'image/png';
  }
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  return null;
}

/** The audit trail names each logo by its fingerprint, so a replaced one can be identified. */
async function logoFingerprint(db: Db, id: string) {
  const row = await db.institution.findUniqueOrThrow({ where: { id }, select: { logo: true } });
  return row.logo ? sha256Bytes(Buffer.from(row.logo)) : null;
}

export async function setOwnLogo(body: unknown, req: Request) {
  const auth = req.auth!;
  const id = auth.user.institutionId!;
  if (!Buffer.isBuffer(body) || body.length === 0) {
    throw badRequest('Upload a PNG or JPEG image');
  }
  if (body.length > MAX_LOGO_BYTES) throw badRequest('The logo must be 200 KB or smaller');
  const mime = sniffImage(body); // the file's own bytes decide, never the client's header
  if (!mime) throw badRequest('The logo must be a PNG or JPEG image');
  await prisma.$transaction(async (tx) => {
    const previousLogoSha256 = await logoFingerprint(tx, id);
    await tx.institution.update({
      where: { id },
      data: { logo: new Uint8Array(body), logoMimeType: mime },
    });
    await recordAudit(tx, {
      action: 'INSTITUTION_UPDATED',
      actorUserId: auth.user.id,
      institutionId: id,
      entityType: 'institution',
      entityId: id,
      metadata: { changedFields: ['logo'], previousLogoSha256, logoSha256: sha256Bytes(body) },
      req,
    });
  });
  return { hasLogo: true };
}

export async function removeOwnLogo(req: Request) {
  const auth = req.auth!;
  const id = auth.user.institutionId!;
  await prisma.$transaction(async (tx) => {
    const previousLogoSha256 = await logoFingerprint(tx, id);
    await tx.institution.update({ where: { id }, data: { logo: null, logoMimeType: null } });
    await recordAudit(tx, {
      action: 'INSTITUTION_UPDATED',
      actorUserId: auth.user.id,
      institutionId: id,
      entityType: 'institution',
      entityId: id,
      metadata: { changedFields: ['logo'], previousLogoSha256, logoSha256: null },
      req,
    });
  });
  return { hasLogo: false };
}

export async function getOwnLogo(institutionId: string) {
  const inst = await prisma.institution.findUnique({
    where: { id: institutionId },
    select: { logo: true, logoMimeType: true },
  });
  if (!inst?.logo || !inst.logoMimeType) throw notFound('Logo not found');
  return { bytes: Buffer.from(inst.logo), mime: inst.logoMimeType };
}
