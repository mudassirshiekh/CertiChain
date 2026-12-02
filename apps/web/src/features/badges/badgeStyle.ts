import { contrastRatio } from '@certichain/shared';

export const BADGE_STYLE_LABEL = {
  shield: 'Shield',
  hexagon: 'Hexagon',
  circle: 'Seal',
  ribbon: 'Ribbon',
} as const;

/** The icon sits on a white disc, so it must read against white */
export const iconColour = (color: string) =>
  contrastRatio(color, '#ffffff') >= 3 ? color : '#1e293b';
