import { prisma } from '../../db/prisma';

export const HELD_ISSUANCE_MESSAGE =
  'Held: the institution is suspended or not approved. Nothing is issued until it is reinstated.';

/** True when any of these institutions may not issue right now (platform status or on-chain). */
export async function isIssuanceHeld(institutionIds: string[]): Promise<boolean> {
  const held = await prisma.institution.count({
    where: {
      id: { in: institutionIds },
      OR: [{ status: { not: 'APPROVED' } }, { onchainSuspended: true }],
    },
  });
  return held > 0;
}
