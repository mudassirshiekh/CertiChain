import type { BadgeDesign, BadgeIcon } from '@certichain/shared';
import { useId } from 'react';
import { iconColour } from './badgeStyle';

/** 24x24 stroke icons drawn inside the badge centre */
const ICONS: Record<BadgeIcon, string> = {
  award: '<circle cx="12" cy="8" r="6"/><path d="M15.5 13.5 17 22l-5-3-5 3 1.5-8.5"/>',
  star: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8-6.2-3.3-6.2 3.3L8 14.2l-5-4.9 6.9-1z"/>',
  book: '<path d="M4 19.5V5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0-2 2.5Z"/><path d="M8 7h8M8 11h6"/>',
  code: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
  flask:
    '<path d="M9 2h6M10 2v6L4 19a2 2 0 0 0 1.8 3h12.4a2 2 0 0 0 1.8-3L14 8V2"/><path d="M7 15h10"/>',
  rocket:
    '<path d="M12 2c4 2 6 6 6 10l-3 3H9l-3-3c0-4 2-8 6-10Z"/><circle cx="12" cy="9" r="1.5"/><path d="m9 15-2 5 5-2m3-3 2 5-5-2"/>',
  heart: '<path d="M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11Z"/>',
  globe:
    '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/>',
};

/** Outline of each badge style, drawn in a 200x200 box */
function Shape({ style, color }: { style: BadgeDesign['style']; color: string }) {
  const ring = { fill: 'none', stroke: '#ffffff', strokeOpacity: 0.55, strokeWidth: 2 };
  switch (style) {
    case 'shield':
      return (
        <>
          <path d="M100 8 178 36v62c0 46-34 80-78 94-44-14-78-48-78-94V36Z" fill={color} />
          <path d="M100 18 168 42v56c0 40-29 70-68 83-39-13-68-43-68-83V42Z" {...ring} />
        </>
      );
    case 'hexagon':
      return (
        <>
          <path d="M100 6 180 52v96l-80 46-80-46V52Z" fill={color} />
          <path d="M100 17 170 58v84l-70 40-70-40V58Z" {...ring} />
        </>
      );
    case 'ribbon':
      return (
        <>
          <path
            d="m62 120-20 74 38-18 20 18 20-74Zm76 0 20 74-38-18-20 18-20-74Z"
            fill={color}
            fillOpacity={0.78}
          />
          <circle cx="100" cy="86" r="80" fill={color} />
          <circle cx="100" cy="86" r="70" {...ring} />
        </>
      );
    default:
      return (
        <>
          <circle cx="100" cy="100" r="94" fill={color} />
          <circle cx="100" cy="100" r="82" {...ring} />
          <circle
            cx="100"
            cy="100"
            r="72"
            fill="none"
            stroke="#ffffff"
            strokeOpacity={0.3}
            strokeDasharray="2 6"
            strokeWidth={3}
            strokeLinecap="round"
          />
        </>
      );
  }
}

/** Centre of the emblem disc for each style */
const CENTRE: Record<BadgeDesign['style'], [number, number]> = {
  shield: [100, 96],
  hexagon: [100, 100],
  circle: [100, 100],
  ribbon: [100, 86],
};

/**
 * Pure SVG badge (no scripts, no external loads). The same markup is rasterised for the PNG download,
 * so what you see is exactly what is exported.
 */
export function BadgeArt({
  design,
  size = 160,
  title,
  imageSrc,
}: {
  design: BadgeDesign;
  size?: number;
  title?: string;
  /** Overrides design.imageUrl, e.g. with an inlined data URL for export */
  imageSrc?: string | null;
}) {
  const clip = useId();
  const [cx, cy] = CENTRE[design.style];
  const src = imageSrc ?? design.imageUrl;
  const h = design.style === 'ribbon' ? 200 : 200;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 200 ${h}`}
      width={size}
      height={size * (h / 200)}
      role="img"
      aria-label={title ?? 'Badge'}
    >
      <defs>
        <clipPath id={clip}>
          <circle cx={cx} cy={cy} r="46" />
        </clipPath>
      </defs>
      <Shape style={design.style} color={design.color} />
      <circle cx={cx} cy={cy} r="50" fill="#ffffff" />
      {src ? (
        <image
          href={src}
          x={cx - 46}
          y={cy - 46}
          width="92"
          height="92"
          preserveAspectRatio="xMidYMid slice"
          clipPath={`url(#${clip})`}
        />
      ) : (
        <g
          transform={`translate(${cx - 31} ${cy - 31}) scale(2.58)`}
          fill="none"
          stroke={iconColour(design.color)}
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          dangerouslySetInnerHTML={{ __html: ICONS[design.icon] }}
        />
      )}
    </svg>
  );
}
