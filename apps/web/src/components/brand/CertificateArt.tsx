/**
 * Original decorative illustration: stacked certificate cards, a QR block and a verification shield.
 * Pure SVG using theme tokens, so it follows light and dark mode. Purely decorative (aria-hidden).
 */
export function CertificateArt({ className }: { className?: string }) {
  const cells: [number, number][] = [
    [0, 0],
    [1, 0],
    [2, 0],
    [0, 1],
    [2, 1],
    [3, 1],
    [1, 2],
    [2, 2],
    [0, 3],
    [3, 3],
    [1, 3],
    [3, 0],
  ];
  return (
    <svg viewBox="0 0 520 380" className={className} aria-hidden role="presentation">
      <defs>
        <linearGradient id="ca-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="oklch(0.62 0.2 262)" />
          <stop offset="1" stopColor="oklch(0.8 0.13 195)" />
        </linearGradient>
        <radialGradient id="ca-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="oklch(0.62 0.2 262)" stopOpacity="0.35" />
          <stop offset="1" stopColor="oklch(0.62 0.2 262)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="260" cy="330" rx="210" ry="26" fill="url(#ca-glow)" />
      <g transform="rotate(-6 260 190)">
        <rect
          x="150"
          y="40"
          width="300"
          height="200"
          rx="16"
          fill="var(--card)"
          stroke="var(--border)"
          opacity="0.55"
          transform="translate(30 -14)"
        />
        <rect
          x="120"
          y="60"
          width="300"
          height="200"
          rx="16"
          fill="var(--card)"
          stroke="var(--border)"
          opacity="0.8"
          transform="translate(14 -6)"
        />
        <rect
          x="100"
          y="80"
          width="300"
          height="200"
          rx="16"
          fill="var(--card)"
          stroke="url(#ca-g)"
          strokeWidth="2"
        />
        <circle cx="250" cy="122" r="22" fill="url(#ca-g)" />
        <path
          d="m240 122 7 7 14-15"
          fill="none"
          stroke="#fff"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <text
          x="250"
          y="170"
          textAnchor="middle"
          fontSize="20"
          fontWeight="600"
          fill="var(--foreground)"
        >
          Verified Certificate
        </text>
        <rect x="150" y="190" width="120" height="8" rx="4" fill="var(--muted)" />
        <rect x="150" y="208" width="84" height="8" rx="4" fill="var(--muted)" />
        <g transform="translate(318 188)">
          <rect width="56" height="56" rx="6" fill="var(--foreground)" opacity="0.92" />
          {cells.map(([x, y]) => (
            <rect
              key={`${x}-${y}`}
              x={6 + x * 11}
              y={6 + y * 11}
              width="9"
              height="9"
              fill="var(--card)"
            />
          ))}
        </g>
      </g>
      <g transform="translate(70 190)">
        <path d="M60 0 118 22v52c0 36-26 62-58 76C28 136 2 110 2 74V22Z" fill="url(#ca-g)" />
        <path
          d="M60 14 106 32v42c0 28-20 50-46 62C34 124 14 102 14 74V32Z"
          fill="none"
          stroke="#fff"
          strokeOpacity="0.5"
          strokeWidth="2"
        />
        <path
          d="m38 76 16 16 30-34"
          fill="none"
          stroke="#fff"
          strokeWidth="9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <ellipse cx="130" cy="338" rx="80" ry="12" fill="oklch(0.62 0.2 262)" opacity="0.25" />
    </svg>
  );
}
