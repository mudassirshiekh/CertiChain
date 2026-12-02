import type { StudentBadge } from '@certichain/shared';
import { saveBlob } from '../share/card';
import { renderBadgePng } from './badgeCard';

export const badgeUrl = (verifyId: string) => `${window.location.origin}/badges/${verifyId}`;
export const STATE_PILL = {
  active: ['teal', 'Active'],
  expired: ['neutral', 'Expired'],
  revoked: ['red', 'Revoked'],
} as const;

export async function downloadBadgePng(b: StudentBadge) {
  saveBlob(await renderBadgePng(b, badgeUrl(b.verifyId)), `certichain-badge-${b.verifyId}.png`);
}
