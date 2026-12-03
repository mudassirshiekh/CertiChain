import type { Db } from '../../db/prisma';
import type { InstitutionStatus } from '../../generated/prisma/enums';
import { conflict } from '../../lib/errors';

/**
 * Institution name rules. Names are compared on a key that ignores case, spacing, punctuation and
 * compatibility forms. Names are already limited to printable Latin-1, but look-alikes inside it
 * (accented letters, I/l/1, O/0) are not folded: platform-admin review is the control for those.
 */
export const institutionNameKey = (name: string) =>
  name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

/** A verified identity stays claimed while its institution exists, suspended or not. */
const VERIFIED_STATUSES: InstitutionStatus[] = ['APPROVED', 'SUSPENDED'];

async function namesakeExists(
  db: Db,
  name: string,
  where: { excludeId?: string; statuses?: InstitutionStatus[] },
) {
  const key = institutionNameKey(name);
  const rows = await db.institution.findMany({
    where: {
      isDemo: false,
      ...(where.statuses && { status: { in: where.statuses } }),
      ...(where.excludeId && { id: { not: where.excludeId } }),
    },
    select: { name: true },
  });
  return rows.some((r) => institutionNameKey(r.name) === key);
}

/** A sandbox institution must never carry the name of a non-demo institution. */
export async function assertNameNotReserved(db: Db, name: string, excludeId?: string) {
  if (await namesakeExists(db, name, { excludeId })) {
    throw conflict(
      'This name is used by a verified institution. Choose a different name for the demo account.',
      'DEMO_NAME_RESERVED',
    );
  }
}

/** No second non-demo institution may take the name of one that has been verified. */
export async function assertNoVerifiedNamesake(db: Db, name: string, excludeId?: string) {
  if (await namesakeExists(db, name, { excludeId, statuses: VERIFIED_STATUSES })) {
    throw conflict(
      'An institution with this name is already verified on CertiChain. Contact CertiChain if this is your organisation.',
      'INSTITUTION_NAME_TAKEN',
    );
  }
}

/** Serialises approvals and verified renames of one name, until the transaction ends. */
export async function lockInstitutionName(tx: Db, name: string) {
  const key = `institution-name:${institutionNameKey(name)}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

/** Locks the institution row, so an owner edit and an admin decision cannot interleave. */
export async function lockInstitutionRow(tx: Db, id: string) {
  await tx.$executeRaw`SELECT 1 FROM institutions WHERE id = ${id}::uuid FOR UPDATE`;
}
