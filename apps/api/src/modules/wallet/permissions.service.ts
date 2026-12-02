import { Wallet } from 'ethers';
import {
  WALLET_PERMISSION_ISSUE,
  WALLET_PERMISSION_REVOKE,
  type PreparedTransaction,
} from '@certichain/shared';
import type { Request } from 'express';
import {
  chainIdForTarget,
  configuredRegistries,
  getRegistryContext,
} from '../../blockchain/registries';
import { type RegistryReader } from '../../blockchain/registry-reader';
import { env } from '../../config/env';
import { prisma, type Db } from '../../db/prisma';
import { Prisma } from '../../generated/prisma/client';
import type { Role, UserStatus, WalletPermissionStatus } from '../../generated/prisma/enums';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { recordAudit } from '../audit/audit.service';

const LIVE: WalletPermissionStatus[] = ['PENDING_GRANT', 'ACTIVE', 'PENDING_REVOKE'];
const MAX_ROWS = 200;
const ZERO32 = '0x' + '0'.repeat(64);

/** On-chain permission bits a user may hold, mirroring today's RBAC. */
export function allowedPermissions(role: Role, status: UserStatus): number {
  if (status !== 'ACTIVE') return 0;
  if (role === 'INSTITUTION_ADMIN') return WALLET_PERMISSION_ISSUE | WALLET_PERMISSION_REVOKE;
  if (role === 'ISSUER') return WALLET_PERMISSION_ISSUE;
  return 0;
}

const permissionNames = (bits: number) => [
  ...(bits & WALLET_PERMISSION_ISSUE ? ['ISSUE'] : []),
  ...(bits & WALLET_PERMISSION_REVOKE ? ['REVOKE'] : []),
];

/**
 * A mined receipt is already verified; the live state is read to stop an old transaction from being
 * replayed. Public RPC endpoints sit behind several nodes, so a read right after a receipt can come
 * from a node one block behind. Look again for a few seconds; the state must still match in the end.
 */
async function settles<T>(read: () => Promise<T>, ok: (value: T) => boolean) {
  for (let attempt = 0; attempt < 8; attempt++) {
    if (ok(await read())) return true;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

/** The registry this institution is bound to; never another one, never a global. */
async function contextFor(institutionId: string) {
  const inst = await prisma.institution.findUniqueOrThrow({
    where: { id: institutionId },
    select: { registryTarget: true },
  });
  return getRegistryContext(inst.registryTarget);
}
const readerFor = async (institutionId: string) => (await contextFor(institutionId)).reader;

// ───────────────────────────── Serialisation ──────────────────────────────

interface Row {
  id: string;
  institutionId: string;
  userId: string;
  address: string;
  permissions: number;
  status: WalletPermissionStatus;
  txHash: string | null;
  confirmedAt: Date | null;
  createdAt: Date;
}

async function serialize(db: Db, rows: Row[]) {
  const users = await db.user.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.userId))] } },
    select: { id: true, name: true, email: true, role: true, status: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));
  return rows.map((r) => ({
    id: r.id,
    institutionId: r.institutionId,
    address: r.address,
    permissions: permissionNames(r.permissions),
    status: r.status,
    txHash: r.txHash,
    confirmedAt: r.confirmedAt,
    createdAt: r.createdAt,
    user: byId.get(r.userId) ?? null,
  }));
}

// ───────────────────────────── Institution side ───────────────────────────

/** Wallet permissions, eligible wallets and the signing mode of the caller's institution. */
export async function getInstitutionWalletState(institutionId: string) {
  const [institution, rows, wallets] = await Promise.all([
    prisma.institution.findUniqueOrThrow({
      where: { id: institutionId },
      select: { status: true, signingMode: true, onchainSuspended: true, registryTarget: true },
    }),
    prisma.walletPermission.findMany({
      where: { institutionId },
      orderBy: { createdAt: 'desc' },
      take: MAX_ROWS,
    }),
    prisma.userWallet.findMany({
      where: {
        user: { institutionId, status: 'ACTIVE', role: { in: ['ISSUER', 'INSTITUTION_ADMIN'] } },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        address: true,
        user: { select: { id: true, name: true, email: true, role: true } },
      },
    }),
  ]);
  const liveAddresses = new Set(rows.filter((r) => LIVE.includes(r.status)).map((r) => r.address));
  const activeIssuers = rows.filter(
    (r) => r.status === 'ACTIVE' && r.permissions & WALLET_PERMISSION_ISSUE,
  ).length;
  return {
    signingMode: institution.signingMode,
    walletSigningAvailable:
      env.WALLET_SIGNING_ENABLED &&
      !!(institution.registryTarget === 'SANDBOX'
        ? env.SANDBOX_ATTESTER_PRIVATE_KEY
        : env.ATTESTER_PRIVATE_KEY),
    institutionStatus: institution.status,
    onchainSuspended: institution.onchainSuspended,
    activeIssuerWallets: activeIssuers,
    awaitingSignatures: await prisma.blockchainJob.count({
      where: { institutionId, signingMode: 'WALLET', status: 'AWAITING_SIGNATURE' },
    }),
    permissions: await serialize(prisma, rows),
    eligibleWallets: wallets
      .filter((w) => !liveAddresses.has(w.address))
      .map((w) => ({
        id: w.id,
        address: w.address,
        user: w.user,
        permissions: permissionNames(allowedPermissions(w.user.role, 'ACTIVE')),
      })),
  };
}

/** An institution admin asks the platform to authorise a team member's linked wallet on-chain. */
export async function requestWalletPermission(walletId: string, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  const wallet = await prisma.userWallet.findFirst({
    where: { id: walletId, user: { institutionId } },
    select: { id: true, address: true, user: { select: { id: true, role: true, status: true } } },
  });
  if (!wallet) throw notFound('Wallet not found');
  const institution = await prisma.institution.findUniqueOrThrow({
    where: { id: institutionId },
    select: { status: true },
  });
  if (institution.status !== 'APPROVED') {
    throw forbidden(
      'Only approved institutions can request wallet permissions',
      'INSTITUTION_NOT_APPROVED',
    );
  }
  const permissions = allowedPermissions(wallet.user.role, wallet.user.status);
  if (permissions === 0) {
    throw conflict('This user cannot hold on-chain permissions', 'USER_NOT_ELIGIBLE');
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const row = await tx.walletPermission.create({
        data: {
          institutionId,
          userId: wallet.user.id,
          walletId: wallet.id,
          address: wallet.address,
          permissions,
          status: 'PENDING_GRANT',
          requestedById: auth.user.id,
        },
      });
      await recordAudit(tx, {
        action: 'WALLET_PERMISSION_REQUESTED',
        actorUserId: auth.user.id,
        institutionId,
        entityType: 'wallet_permission',
        entityId: row.id,
        metadata: {
          address: wallet.address,
          permissions: permissionNames(permissions),
          userId: wallet.user.id,
        },
        req,
      });
      return (await serialize(tx, [row]))[0]!;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw conflict(
        'This wallet already has a permission request or authorisation',
        'PERMISSION_EXISTS',
      );
    }
    throw error;
  }
}

/**
 * Sandbox shortcut for demo institutions on the LOCAL chain only: the server's throwaway manager key
 * authorises the wallet, and the same receipt/event/state verification runs before the mirror
 * changes. Production institutions never take this path; failures just leave the normal request.
 */
export async function autoAuthorizeDemoRequest(
  id: string,
  req: Request,
  options: { healOnly?: boolean } = {},
) {
  if (
    !env.DEMO_MODE_ENABLED ||
    !env.DEMO_AUTO_AUTHORIZE_WALLETS ||
    !env.DEMO_AUTHORIZER_PRIVATE_KEY
  ) {
    return null;
  }
  const { row } = await loadRow(id);
  const inst = await prisma.institution.findUnique({
    where: { id: row.institutionId },
    select: { isDemo: true, registryTarget: true },
  });
  // Demo institutions only. The manager key is only ever used where it cannot reach real records:
  // the separate sandbox registry, or the throwaway local chain.
  if (!inst?.isDemo) return null;
  const ctx = await contextFor(row.institutionId);
  if (!(
    inst.registryTarget === 'SANDBOX' ||
    (ctx.chainId === 31337 && inst.registryTarget === 'PRODUCTION')
  )) {
    return null;
  }
  if (inst.registryTarget === 'PRODUCTION' && env.CHAIN_ID !== 31337) return null;
  const { row: current, institution: owner } = await loadRow(id);
  if (current.status !== 'PENDING_GRANT') return null;
  const manager = new Wallet(env.DEMO_AUTHORIZER_PRIVATE_KEY, ctx.reader.provider);
  // A previous attempt may have been mined but not recorded (e.g. a lagging RPC node). If the registry
  // already shows exactly this authorisation, finish through the normal verifier using its real
  // transaction; never send a second transaction and never edit the mirror directly.
  const onChain = await ctx.reader.walletAuthorization(current.address);
  if (
    onChain.issuerId === owner.onchainIssuerId.toLowerCase() &&
    onChain.permissions === current.permissions
  ) {
    const mined = await ctx.reader.findAuthorizationTransaction(current.address);
    if (mined) {
      // Trusted only if the mining transaction was sent by this registry's sandbox manager
      return confirmWalletTransaction(id, mined.txHash.toLowerCase(), req, manager.address);
    }
    return null;
  }
  if (options.healOnly) return null; // finishing earlier work never sends a new transaction
  const prepared = await prepareWalletTransaction(id);
  // Never trust the registry blindly: the key must really be this registry's manager, and the call
  // is sent to the context's own contract only
  if (prepared.to.toLowerCase() !== ctx.registryAddress || prepared.chainId !== ctx.chainId)
    return null;
  const sent = await manager.sendTransaction({ to: prepared.to, data: prepared.data });
  await sent.wait();
  return confirmWalletTransaction(id, sent.hash.toLowerCase(), req, manager.address);
}

/** Cancels a pending request, or asks the platform to remove an active authorisation. */
export async function withdrawWalletPermission(id: string, req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  return prisma.$transaction(async (tx) => {
    const row = await tx.walletPermission.findFirst({ where: { id, institutionId } });
    if (!row) throw notFound('Wallet permission not found');
    let next: WalletPermissionStatus;
    if (row.status === 'PENDING_GRANT') next = 'REVOKED';
    else if (row.status === 'ACTIVE') next = 'PENDING_REVOKE';
    else throw conflict('Nothing to withdraw for this permission', 'INVALID_PERMISSION_STATE');

    const { count } = await tx.walletPermission.updateMany({
      where: { id, institutionId, status: row.status },
      data: { status: next },
    });
    if (count === 0) {
      throw conflict('This permission just changed. Refresh and try again.', 'CONFLICT');
    }
    await recordAudit(tx, {
      action: 'WALLET_PERMISSION_CHANGED',
      actorUserId: auth.user.id,
      institutionId,
      entityType: 'wallet_permission',
      entityId: id,
      metadata: { from: row.status, to: next, reason: 'INSTITUTION_REQUEST', address: row.address },
      req,
    });
    return (await serialize(tx, [{ ...row, status: next }]))[0]!;
  });
}

/** WALLET mode needs the feature enabled, an approved institution and an active issuing wallet. */
export async function setSigningMode(mode: 'CUSTODIAL' | 'WALLET', req: Request) {
  const auth = req.auth!;
  const institutionId = auth.user.institutionId!;
  await prisma.$transaction(async (tx) => {
    // Serialise against concurrent changes for this institution
    await tx.$queryRaw`SELECT id FROM institutions WHERE id = ${institutionId}::uuid FOR UPDATE`;
    const institution = await tx.institution.findUniqueOrThrow({
      where: { id: institutionId },
      select: { status: true, signingMode: true, registryTarget: true },
    });
    if (institution.signingMode === mode) return;
    if (mode === 'WALLET') {
      if (!env.WALLET_SIGNING_ENABLED) {
        throw conflict(
          'Wallet signing is not enabled on this server yet',
          'WALLET_SIGNING_UNAVAILABLE',
        );
      }
      if (institution.status !== 'APPROVED') {
        throw forbidden(
          'Only approved institutions can use wallet signing',
          'INSTITUTION_NOT_APPROVED',
        );
      }
      if (
        !(institution.registryTarget === 'SANDBOX'
          ? env.SANDBOX_ATTESTER_PRIVATE_KEY
          : env.ATTESTER_PRIVATE_KEY)
      ) {
        throw conflict(
          'The platform co-signing key is not configured on this server',
          'WALLET_SIGNING_UNAVAILABLE',
        );
      }
      const inFlightBatch = await tx.certificate.count({
        where: { institutionId, status: 'PENDING', batchId: { not: null } },
      });
      if (inFlightBatch > 0) {
        throw conflict(
          'A bulk batch is still being processed. Wait for it to finish before switching to wallet signing.',
          'BATCH_IN_PROGRESS',
        );
      }
      const active = await tx.walletPermission.findMany({
        where: { institutionId, status: 'ACTIVE' },
        select: { permissions: true, userId: true },
      });
      const issuers = active.filter((r) => r.permissions & WALLET_PERMISSION_ISSUE);
      const owners = await tx.user.count({
        where: { id: { in: issuers.map((r) => r.userId) }, institutionId, status: 'ACTIVE' },
      });
      if (owners === 0) {
        throw conflict(
          'Authorise at least one wallet for issuing before switching to wallet signing',
          'NO_ACTIVE_WALLET',
        );
      }
    }
    let converted = 0;
    if (mode === 'CUSTODIAL') {
      const inFlight = await tx.blockchainJob.count({
        where: { institutionId, signingMode: 'WALLET', status: 'SUBMITTED' },
      });
      if (inFlight > 0) {
        throw conflict(
          'A wallet transaction is still being confirmed. Wait for it to finish before switching.',
          'WALLET_JOBS_IN_FLIGHT',
        );
      }
      // Explicit choice by an admin: waiting signatures are handed to the server's relayer
      const res = await tx.blockchainJob.updateMany({
        where: { institutionId, signingMode: 'WALLET', status: 'AWAITING_SIGNATURE' },
        data: {
          status: 'QUEUED',
          signingMode: 'CUSTODIAL',
          institutionId: null,
          runAfter: new Date(),
        },
      });
      converted = res.count;
    }
    await tx.institution.update({ where: { id: institutionId }, data: { signingMode: mode } });
    await recordAudit(tx, {
      action: 'INSTITUTION_SIGNING_MODE_CHANGED',
      actorUserId: auth.user.id,
      institutionId,
      entityType: 'institution',
      entityId: institutionId,
      metadata: { from: institution.signingMode, to: mode, jobsHandedToServer: converted },
      req,
    });
  });
  return getInstitutionWalletState(institutionId);
}

// ───────────────────────────── Off-chain removal hooks ─────────────────────

/**
 * Called inside the caller's transaction when a user's role or status changes. Pending requests
 * are cancelled and active authorisations are queued for on-chain removal.
 */
export async function reconcileUserPermissions(
  tx: Db,
  user: { id: string; role: Role; status: UserStatus },
  reason: string,
  req: Request,
) {
  const allowed = allowedPermissions(user.role, user.status);
  const rows = await tx.walletPermission.findMany({
    where: { userId: user.id, status: { in: ['PENDING_GRANT', 'ACTIVE'] } },
  });
  for (const row of rows) {
    if ((row.permissions & ~allowed) === 0) continue;
    await transitionForRemoval(tx, row, reason, req);
  }
}

/** Called inside the unlink transaction, before the wallet row is deleted. */
export async function reconcileUnlinkedWallet(tx: Db, walletId: string, req: Request) {
  const rows = await tx.walletPermission.findMany({
    where: { walletId, status: { in: ['PENDING_GRANT', 'ACTIVE'] } },
  });
  for (const row of rows) await transitionForRemoval(tx, row, 'WALLET_UNLINKED', req);
}

/** Called when an institution stops being APPROVED: pending requests can never be granted. */
export async function cancelPendingGrants(
  tx: Db,
  institutionId: string,
  reason: string,
  req: Request,
) {
  const rows = await tx.walletPermission.findMany({
    where: { institutionId, status: 'PENDING_GRANT' },
  });
  for (const row of rows) await transitionForRemoval(tx, row, reason, req);
}

async function transitionForRemoval(
  tx: Db,
  row: { id: string; institutionId: string; status: WalletPermissionStatus; address: string },
  reason: string,
  req: Request,
) {
  const next: WalletPermissionStatus =
    row.status === 'PENDING_GRANT' ? 'REVOKED' : 'PENDING_REVOKE';
  const { count } = await tx.walletPermission.updateMany({
    where: { id: row.id, status: row.status },
    data: { status: next },
  });
  if (count === 0) return;
  await recordAudit(tx, {
    action: 'WALLET_PERMISSION_CHANGED',
    actorUserId: req.auth?.user.id ?? null,
    institutionId: row.institutionId,
    entityType: 'wallet_permission',
    entityId: row.id,
    metadata: { from: row.status, to: next, reason, address: row.address },
    req,
  });
}

// ───────────────────────────── Platform admin side ────────────────────────

export async function listAdminWalletPermissions(query: { status?: WalletPermissionStatus }) {
  const rows = await prisma.walletPermission.findMany({
    where: { status: query.status ?? { in: LIVE } },
    orderBy: { createdAt: 'asc' },
    take: MAX_ROWS,
  });
  const institutions = await prisma.institution.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.institutionId))] } },
    select: { id: true, name: true, status: true, registryTarget: true },
  });
  const names = new Map(institutions.map((i) => [i.id, i]));
  // Wallets of the same institution that could take over an active permission
  const activeInstitutions = [
    ...new Set(rows.filter((r) => r.status === 'ACTIVE').map((r) => r.institutionId)),
  ];
  const candidates = activeInstitutions.length
    ? await prisma.userWallet.findMany({
        where: {
          user: { institutionId: { in: activeInstitutions }, status: 'ACTIVE' },
        },
        select: {
          id: true,
          address: true,
          user: { select: { name: true, role: true, institutionId: true } },
        },
      })
    : [];
  const liveAddresses = new Set(
    (
      await prisma.walletPermission.findMany({
        where: { institutionId: { in: activeInstitutions }, status: { in: LIVE } },
        select: { address: true },
      })
    ).map((r) => r.address),
  );
  const items = (await serialize(prisma, rows)).map((r, i) => ({
    ...r,
    institution: names.get(r.institutionId) ?? null,
    /** The chain this institution's wallets are authorised on (its own registry) */
    chainId: chainIdForTarget(names.get(r.institutionId)?.registryTarget ?? 'PRODUCTION'),
    rotationCandidates:
      r.status === 'ACTIVE'
        ? candidates
            .filter(
              (c) =>
                c.user.institutionId === r.institutionId &&
                !liveAddresses.has(c.address) &&
                (rows[i]!.permissions & ~allowedPermissions(c.user.role, 'ACTIVE')) === 0,
            )
            .map((c) => ({ id: c.id, address: c.address, userName: c.user.name }))
        : [],
  }));

  const suspensionTasks = await prisma.institution.findMany({
    where: {
      OR: [
        {
          status: { in: ['SUSPENDED', 'REJECTED'] },
          onchainSuspended: false,
          walletPermissions: { some: { status: { in: ['ACTIVE', 'PENDING_REVOKE'] } } },
        },
        { status: { in: ['APPROVED', 'PENDING'] }, onchainSuspended: true },
      ],
    },
    select: { id: true, name: true, status: true, onchainSuspended: true },
  });
  return {
    items,
    suspensionTasks: suspensionTasks.map((i) => ({
      institutionId: i.id,
      institutionName: i.name,
      institutionStatus: i.status,
      action: i.onchainSuspended ? 'REINSTATE' : 'SUSPEND',
    })),
    chain: configuredRegistries().find((r) => r.target === 'PRODUCTION') ?? null,
    /** Every configured registry; each institution signs on the one it is bound to */
    registries: configuredRegistries(),
  };
}

/** Platform admin queues an ACTIVE wallet for on-chain removal (e.g. a compromised key). */
export async function queueWalletRemoval(id: string, req: Request) {
  const adminId = req.auth!.user.id;
  return prisma.$transaction(async (tx) => {
    const row = await tx.walletPermission.findUnique({ where: { id } });
    if (!row) throw notFound('Wallet permission not found');
    if (row.status !== 'ACTIVE') {
      throw conflict(
        'Only active permissions can be queued for removal',
        'INVALID_PERMISSION_STATE',
      );
    }
    const { count } = await tx.walletPermission.updateMany({
      where: { id, status: 'ACTIVE' },
      data: { status: 'PENDING_REVOKE' },
    });
    if (count === 0) throw raced();
    await recordAudit(tx, {
      action: 'WALLET_PERMISSION_CHANGED',
      actorUserId: adminId,
      institutionId: row.institutionId,
      entityType: 'wallet_permission',
      entityId: id,
      metadata: {
        from: 'ACTIVE',
        to: 'PENDING_REVOKE',
        reason: 'PLATFORM_REQUEST',
        address: row.address,
      },
      req,
    });
    return (await serialize(tx, [{ ...row, status: 'PENDING_REVOKE' }]))[0]!;
  });
}

/** Whether an institution should currently be suspended on-chain. */
const shouldBeSuspended = (status: string) => status === 'SUSPENDED' || status === 'REJECTED';

function buildTx(
  reader: RegistryReader,
  fn: string,
  args: unknown[],
  summary: string,
): PreparedTransaction {
  return {
    chainId: reader.chainId,
    to: reader.registryAddress,
    data: reader.iface.encodeFunctionData(fn, args),
    summary,
  };
}

async function loadRow(id: string) {
  const row = await prisma.walletPermission.findUnique({ where: { id } });
  if (!row) throw notFound('Wallet permission not found');
  const institution = await prisma.institution.findUniqueOrThrow({
    where: { id: row.institutionId },
    select: { id: true, name: true, status: true, onchainIssuerId: true },
  });
  return { row, institution };
}

/** Builds the unsigned transaction for a pending grant or revoke. Nothing changes until it is confirmed. */
export async function prepareWalletTransaction(id: string) {
  const { row, institution } = await loadRow(id);
  const reader = await readerFor(row.institutionId);
  if (row.status === 'PENDING_GRANT') {
    if (institution.status !== 'APPROVED') {
      throw conflict('The institution is not approved', 'INSTITUTION_NOT_APPROVED');
    }
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: row.userId },
      select: { role: true, status: true, institutionId: true },
    });
    const allowed = allowedPermissions(user.role, user.status);
    if (user.institutionId !== row.institutionId || (row.permissions & ~allowed) !== 0) {
      throw conflict('The user no longer qualifies for these permissions', 'USER_NOT_ELIGIBLE');
    }
    const current = await reader.walletAuthorization(row.address);
    if (
      current.issuerId !== ZERO32 &&
      current.issuerId !== institution.onchainIssuerId.toLowerCase()
    ) {
      throw conflict(
        'This wallet is already authorised for another institution on-chain',
        'WALLET_BOUND_ELSEWHERE',
      );
    }
    return buildTx(
      reader,
      'authorizeWallet',
      [row.address, institution.onchainIssuerId, row.permissions],
      `Authorise ${row.address} for ${institution.name} (${permissionNames(row.permissions).join(' + ')})`,
    );
  }
  if (row.status === 'PENDING_REVOKE') {
    return buildTx(
      reader,
      'deauthorizeWallet',
      [row.address],
      `Remove all permissions of ${row.address} (${institution.name})`,
    );
  }
  throw conflict('This permission has nothing pending', 'INVALID_PERMISSION_STATE');
}

interface ChainEvent {
  name: string;
  args: Record<string, unknown>;
}

/**
 * Loads a transaction and verifies it against the chain: mined, successful, sent to the registry on
 * the configured chain, enough confirmations, signed by a wallet linked to the confirming platform
 * admin. Returns the decoded call and the registry's own events.
 */
async function verifyRegistryTransaction(
  reader: RegistryReader,
  txHash: string,
  signerCheck: string | { trusted: string },
) {
  const [tx, receipt] = await Promise.all([
    reader.provider.getTransaction(txHash),
    reader.provider.getTransactionReceipt(txHash),
  ]);
  if (!tx || !receipt) throw conflict('The transaction is not mined yet', 'TX_PENDING');
  if (receipt.status !== 1) throw conflict('The transaction was reverted on-chain', 'TX_REVERTED');
  if (Number(tx.chainId) !== reader.chainId) {
    throw badRequest('The transaction is on a different network', 'TX_WRONG_CHAIN');
  }
  if (tx.to?.toLowerCase() !== reader.registryAddress) {
    throw badRequest(
      'The transaction was not sent to the CertiChain registry',
      'TX_WRONG_CONTRACT',
    );
  }
  const head = await reader.provider.getBlockNumber();
  if (head - receipt.blockNumber + 1 < reader.confirmations) {
    throw conflict('Waiting for more block confirmations', 'TX_PENDING');
  }
  const signer = receipt.from.toLowerCase();
  if (typeof signerCheck === 'object') {
    // Local demo sandbox only: the server's own throwaway manager key signed it
    if (signer !== signerCheck.trusted.toLowerCase()) {
      throw forbidden(
        'The transaction was not signed by the sandbox authoriser',
        'TX_SIGNER_NOT_LINKED',
      );
    }
  } else {
    const linked = await prisma.userWallet.findFirst({
      where: { userId: signerCheck, address: signer },
      select: { id: true },
    });
    if (!linked) {
      throw forbidden(
        'The transaction was not signed by a wallet linked to your account. Link your manager wallet in Settings first.',
        'TX_SIGNER_NOT_LINKED',
      );
    }
  }
  const call = reader.iface.parseTransaction({ data: tx.data });
  const events: ChainEvent[] = [];
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== reader.registryAddress) continue;
    const parsed = reader.iface.parseLog({ topics: [...log.topics], data: log.data });
    if (parsed) events.push({ name: parsed.name, args: parsed.args.toObject() });
  }
  return { call, events };
}

const authEvent = (e: ChainEvent) =>
  e.name === 'WalletAuthorizationChanged'
    ? {
        wallet: String(e.args.wallet).toLowerCase(),
        issuerId: String(e.args.issuerId).toLowerCase(),
        permissions: Number(e.args.permissions),
      }
    : null;

/** True when the transaction emitted exactly the expected authorisation events and nothing else. */
function onlyAuthEvents(
  events: ChainEvent[],
  expected: { wallet: string; issuerId: string; permissions: number }[],
) {
  const actual = events.map(authEvent);
  if (actual.length !== expected.length || actual.some((a) => a === null)) return false;
  return expected.every((x) =>
    actual.some(
      (a) =>
        a!.wallet === x.wallet && a!.issuerId === x.issuerId && a!.permissions === x.permissions,
    ),
  );
}

const wrongTx = () => badRequest('The transaction does not match this request', 'TX_MISMATCH');
const stateChanged = () =>
  conflict('The on-chain state no longer matches this transaction', 'ONCHAIN_STATE_MISMATCH');
const raced = () => conflict('This item just changed. Refresh and try again.', 'CONFLICT');

/** Verifies the admin's grant/revoke transaction, then updates the mirror row. */
export async function confirmWalletTransaction(
  id: string,
  txHash: string,
  req: Request,
  trustedDemoSigner?: string,
) {
  const adminId = req.auth!.user.id;
  const { row, institution } = await loadRow(id);
  const reader = await readerFor(row.institutionId);
  if (row.status !== 'PENDING_GRANT' && row.status !== 'PENDING_REVOKE') {
    throw conflict('This permission has nothing pending', 'INVALID_PERMISSION_STATE');
  }
  const granting = row.status === 'PENDING_GRANT';
  const issuerId = institution.onchainIssuerId.toLowerCase();
  const { call, events } = await verifyRegistryTransaction(
    reader,
    txHash,
    trustedDemoSigner ? { trusted: trustedDemoSigner } : adminId,
  );

  if (call?.name !== (granting ? 'authorizeWallet' : 'deauthorizeWallet')) throw wrongTx();
  const expected = { wallet: row.address, issuerId, permissions: granting ? row.permissions : 0 };
  if (!onlyAuthEvents(events, [expected])) throw wrongTx();
  // The chain's current state must agree, so an old transaction cannot be replayed to flip the mirror
  const consistent = await settles(
    () => reader.walletAuthorization(row.address),
    (state) =>
      granting
        ? state.issuerId === issuerId && state.permissions === row.permissions
        : state.issuerId === ZERO32 && state.permissions === 0,
  );
  if (!consistent) throw stateChanged();

  const next: WalletPermissionStatus = granting ? 'ACTIVE' : 'REVOKED';
  return prisma.$transaction(async (tx) => {
    const confirmedAt = new Date();
    const { count } = await tx.walletPermission.updateMany({
      where: { id, status: row.status },
      data: { status: next, txHash, confirmedAt },
    });
    if (count === 0) throw raced();
    await recordAudit(tx, {
      action: 'WALLET_PERMISSION_CHANGED',
      actorUserId: adminId,
      institutionId: row.institutionId,
      entityType: 'wallet_permission',
      entityId: id,
      metadata: {
        from: row.status,
        to: next,
        txHash,
        address: row.address,
        reason: trustedDemoSigner ? 'DEMO_AUTO_AUTHORIZED' : 'ONCHAIN_CONFIRMED',
      },
      req,
    });
    return (await serialize(tx, [{ ...row, status: next, txHash, confirmedAt }]))[0]!;
  });
}

// ───────────────────────────── Rotation ───────────────────────────────────

async function loadRotationTarget(
  row: { institutionId: string; permissions: number },
  newWalletId: string,
) {
  const wallet = await prisma.userWallet.findFirst({
    where: { id: newWalletId, user: { institutionId: row.institutionId } },
    select: { id: true, address: true, user: { select: { id: true, role: true, status: true } } },
  });
  if (!wallet) throw notFound('Replacement wallet not found in this institution');
  if ((row.permissions & ~allowedPermissions(wallet.user.role, wallet.user.status)) !== 0) {
    throw conflict(
      'The replacement wallet owner cannot hold these permissions',
      'USER_NOT_ELIGIBLE',
    );
  }
  const taken = await prisma.walletPermission.findFirst({
    where: { address: wallet.address, status: { in: LIVE } },
    select: { id: true },
  });
  if (taken) throw conflict('The replacement wallet already has a permission', 'PERMISSION_EXISTS');
  return wallet;
}

export async function prepareWalletRotation(id: string, newWalletId: string) {
  const { row, institution } = await loadRow(id);
  const reader = await readerFor(row.institutionId);
  if (row.status !== 'ACTIVE') {
    throw conflict('Only active permissions can be rotated', 'INVALID_PERMISSION_STATE');
  }
  if (institution.status !== 'APPROVED') {
    throw conflict('The institution is not approved', 'INSTITUTION_NOT_APPROVED');
  }
  const target = await loadRotationTarget(row, newWalletId);
  const current = await reader.walletAuthorization(target.address);
  if (current.issuerId !== ZERO32) {
    throw conflict(
      'The replacement wallet is already authorised on-chain',
      'WALLET_BOUND_ELSEWHERE',
    );
  }
  return buildTx(
    reader,
    'rotateWallet',
    [row.address, target.address],
    `Move the permissions of ${institution.name} from ${row.address} to ${target.address}`,
  );
}

export async function confirmWalletRotation(
  id: string,
  newWalletId: string,
  txHash: string,
  req: Request,
) {
  const adminId = req.auth!.user.id;
  const { row, institution } = await loadRow(id);
  const reader = await readerFor(row.institutionId);
  if (row.status !== 'ACTIVE') {
    throw conflict('Only active permissions can be rotated', 'INVALID_PERMISSION_STATE');
  }
  const target = await loadRotationTarget(row, newWalletId);
  const issuerId = institution.onchainIssuerId.toLowerCase();
  const { call, events } = await verifyRegistryTransaction(reader, txHash, adminId);
  if (call?.name !== 'rotateWallet') throw wrongTx();
  const expected = [
    { wallet: row.address, issuerId, permissions: 0 },
    { wallet: target.address, issuerId, permissions: row.permissions },
  ];
  if (!onlyAuthEvents(events, expected)) throw wrongTx();
  const rotated = await settles(
    () =>
      Promise.all([
        reader.walletAuthorization(row.address),
        reader.walletAuthorization(target.address),
      ]),
    ([oldState, newState]) =>
      oldState.issuerId === ZERO32 &&
      newState.issuerId === issuerId &&
      newState.permissions === row.permissions,
  );
  if (!rotated) throw stateChanged();

  try {
    return await prisma.$transaction(async (tx) => {
      const confirmedAt = new Date();
      const { count } = await tx.walletPermission.updateMany({
        where: { id, status: 'ACTIVE' },
        data: { status: 'REVOKED', txHash, confirmedAt },
      });
      if (count === 0) throw raced();
      const created = await tx.walletPermission.create({
        data: {
          institutionId: row.institutionId,
          userId: target.user.id,
          walletId: target.id,
          address: target.address,
          permissions: row.permissions,
          status: 'ACTIVE',
          requestedById: adminId,
          txHash,
          confirmedAt,
        },
      });
      await recordAudit(tx, {
        action: 'WALLET_PERMISSION_CHANGED',
        actorUserId: adminId,
        institutionId: row.institutionId,
        entityType: 'wallet_permission',
        entityId: created.id,
        metadata: {
          reason: 'ROTATED',
          from: row.address,
          to: target.address,
          txHash,
          replaced: id,
        },
        req,
      });
      return (await serialize(tx, [created]))[0]!;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw conflict('The replacement wallet already has a permission', 'PERMISSION_EXISTS');
    }
    throw error;
  }
}

// ───────────────────────────── Suspension sync ────────────────────────────

async function loadSuspensionTarget(institutionId: string) {
  const institution = await prisma.institution.findUnique({
    where: { id: institutionId },
    select: { name: true, status: true, onchainIssuerId: true, onchainSuspended: true },
  });
  if (!institution) throw notFound('Institution not found');
  const desired = shouldBeSuspended(institution.status);
  if (desired === institution.onchainSuspended) {
    throw conflict(
      'The on-chain suspension already matches the institution status',
      'NOTHING_TO_SYNC',
    );
  }
  return { institution, desired };
}

export async function prepareSuspensionSync(institutionId: string) {
  const reader = await readerFor(institutionId);
  const { institution, desired } = await loadSuspensionTarget(institutionId);
  return buildTx(
    reader,
    'setIssuerSuspended',
    [institution.onchainIssuerId, desired],
    `${desired ? 'Suspend' : 'Reinstate'} ${institution.name} on-chain`,
  );
}

export async function confirmSuspensionSync(institutionId: string, txHash: string, req: Request) {
  const reader = await readerFor(institutionId);
  const adminId = req.auth!.user.id;
  const { institution, desired } = await loadSuspensionTarget(institutionId);
  const issuerId = institution.onchainIssuerId.toLowerCase();
  const { call, events } = await verifyRegistryTransaction(reader, txHash, adminId);
  const only = events.length === 1 ? events[0]! : null;
  if (
    call?.name !== 'setIssuerSuspended' ||
    !only ||
    only.name !== 'IssuerSuspensionChanged' ||
    String(only.args.issuerId).toLowerCase() !== issuerId ||
    Boolean(only.args.suspended) !== desired
  ) {
    throw wrongTx();
  }
  if (
    !(await settles(
      () => reader.isIssuerSuspended(institution.onchainIssuerId),
      (suspended) => suspended === desired,
    ))
  ) {
    throw stateChanged();
  }
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.institution.updateMany({
      where: { id: institutionId, onchainSuspended: institution.onchainSuspended },
      data: { onchainSuspended: desired },
    });
    if (count === 0) throw raced();
    await recordAudit(tx, {
      action: 'INSTITUTION_SUSPENSION_SYNCED',
      actorUserId: adminId,
      institutionId,
      entityType: 'institution',
      entityId: institutionId,
      metadata: { suspended: desired, txHash },
      req,
    });
  });
  return { institutionId, onchainSuspended: desired };
}
