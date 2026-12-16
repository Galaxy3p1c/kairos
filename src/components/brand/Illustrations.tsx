/**
 * Ilustraciones de la app (SVG en línea para que sigan el tema y el color de acento).
 */

/** Bienvenida: la marca en órbita con pequeñas chispas. */
export function WelcomeIllustration({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 240 160" fill="none" className={className} aria-hidden="true">
      <defs>
        <radialGradient id="wi-glow" cx="120" cy="80" r="80" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="rgb(var(--color-accent))" stopOpacity=".22" />
          <stop offset="1" stopColor="rgb(var(--color-accent))" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="wi-g" x1="80" y1="120" x2="160" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#00D4AA" />
          <stop offset="1" stopColor="#3B9EFF" />
        </linearGradient>
      </defs>
      <circle cx="120" cy="80" r="80" fill="url(#wi-glow)" />
      <ellipse cx="120" cy="80" rx="96" ry="34" stroke="rgb(var(--color-border-input))" strokeDasharray="2 6" strokeLinecap="round" />
      <ellipse cx="120" cy="80" rx="64" ry="62" stroke="rgb(var(--color-border))" />
      <g className="kairos-orbit" style={{ transformOrigin: '120px 80px' }}>
        <circle cx="216" cy="80" r="4" fill="#3B9EFF" />
        <circle cx="24" cy="80" r="2.5" fill="rgb(var(--color-accent))" opacity=".7" />
      </g>
      <g transform="translate(84 44) scale(.72)">
        <path d="M71.2 15.9A40 40 0 1 0 84.1 28.8" stroke="url(#wi-g)" strokeWidth="5" strokeLinecap="round" opacity=".55" />
        <path d="M36 29v42M41.5 50 62 31.5M41.5 50 64 70.5" stroke="url(#wi-g)" strokeWidth="9.5" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="77.5" cy="22.5" r="6.5" fill="#7CF5D6" className="kairos-spark" />
      </g>
      <path d="M44 30l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="rgb(var(--color-accent))" opacity=".6" />
      <path d="M196 120l1.5 3.5 3.5 1.5-3.5 1.5-1.5 3.5-1.5-3.5-3.5-1.5 3.5-1.5z" fill="#3B9EFF" opacity=".7" />
    </svg>
  )
}

/** Kairos Code: ventana de terminal con cursor. */
export function CodeIllustration({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 240 160" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="ci-g" x1="60" y1="130" x2="180" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#00D4AA" />
          <stop offset="1" stopColor="#3B9EFF" />
        </linearGradient>
      </defs>
      <rect x="36" y="22" width="168" height="116" rx="14" fill="rgb(var(--color-surface))" stroke="rgb(var(--color-border-input))" />
      <path d="M36 36a14 14 0 0 1 14-14h140a14 14 0 0 1 14 14v6H36z" fill="rgb(var(--color-surface-elevated))" />
      <circle cx="52" cy="32" r="3.5" fill="#FF5F57" />
      <circle cx="64" cy="32" r="3.5" fill="#FEBC2E" />
      <circle cx="76" cy="32" r="3.5" fill="#28C840" />
      <path d="M56 64l14 10-14 10" stroke="url(#ci-g)" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="80" y="80" width="26" height="6" rx="3" fill="url(#ci-g)" className="kairos-caret" />
      <rect x="56" y="100" width="92" height="5" rx="2.5" fill="rgb(var(--color-border-input))" />
      <rect x="56" y="112" width="64" height="5" rx="2.5" fill="rgb(var(--color-border-input))" opacity=".6" />
      <rect x="152" y="100" width="28" height="5" rx="2.5" fill="rgb(var(--color-accent))" opacity=".5" />
    </svg>
  )
}

/** Conectores: nodos conectados al centro. */
export function ConnectorsIllustration({ className }: { className?: string }) {
  const nodes = [
    [52, 40], [188, 40], [36, 112], [204, 112], [120, 140],
  ]
  return (
    <svg viewBox="0 0 240 160" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="co-g" x1="90" y1="110" x2="150" y2="50" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#00D4AA" />
          <stop offset="1" stopColor="#3B9EFF" />
        </linearGradient>
      </defs>
      {nodes.map(([x, y], i) => (
        <path
          key={i}
          d={`M120 76L${x} ${y}`}
          stroke="rgb(var(--color-border-input))"
          strokeWidth="2"
          strokeDasharray="3 5"
          strokeLinecap="round"
          className="kairos-flow"
        />
      ))}
      {nodes.map(([x, y], i) => (
        <rect key={i} x={x - 14} y={y - 14} width="28" height="28" rx="8" fill="rgb(var(--color-surface-elevated))" stroke="rgb(var(--color-border-input))" />
      ))}
      <circle cx="52" cy="40" r="5" fill="#3B9EFF" opacity=".8" />
      <rect x="182" y="34" width="12" height="12" rx="3" fill="rgb(var(--color-accent))" opacity=".8" />
      <path d="M30 112h12M36 106v12" stroke="rgb(var(--color-text-muted))" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M198 108l6 8 6-8" stroke="rgb(var(--color-text-muted))" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="120" cy="140" r="5" stroke="rgb(var(--color-accent))" strokeWidth="2.5" />
      <rect x="96" y="52" width="48" height="48" rx="14" fill="rgb(var(--color-surface))" stroke="url(#co-g)" strokeWidth="2" />
      <g transform="translate(100 56) scale(.4)">
        <path d="M36 29v42M41.5 50 62 31.5M41.5 50 64 70.5" stroke="url(#co-g)" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="77.5" cy="22.5" r="7" fill="#7CF5D6" />
      </g>
    </svg>
  )
}

/** Skills: tarjetas apiladas con una chispa. */
export function SkillsIllustration({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 240 160" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="sk-g" x1="80" y1="130" x2="170" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#00D4AA" />
          <stop offset="1" stopColor="#3B9EFF" />
        </linearGradient>
      </defs>
      <rect x="62" y="44" width="104" height="80" rx="12" transform="rotate(-8 114 84)" fill="rgb(var(--color-surface))" stroke="rgb(var(--color-border))" />
      <rect x="70" y="38" width="104" height="80" rx="12" transform="rotate(4 122 78)" fill="rgb(var(--color-surface-elevated))" stroke="rgb(var(--color-border-input))" />
      <rect x="76" y="34" width="104" height="80" rx="12" fill="rgb(var(--color-surface-elevated))" stroke="url(#sk-g)" strokeWidth="2" />
      <rect x="90" y="50" width="22" height="22" rx="6" fill="url(#sk-g)" opacity=".9" />
      <path d="M101 55l1.8 4.2 4.2 1.8-4.2 1.8-1.8 4.2-1.8-4.2-4.2-1.8 4.2-1.8z" fill="#07090D" />
      <rect x="120" y="54" width="44" height="5" rx="2.5" fill="rgb(var(--color-text-muted))" opacity=".7" />
      <rect x="120" y="64" width="30" height="5" rx="2.5" fill="rgb(var(--color-border-input))" />
      <rect x="90" y="84" width="74" height="5" rx="2.5" fill="rgb(var(--color-border-input))" />
      <rect x="90" y="96" width="52" height="5" rx="2.5" fill="rgb(var(--color-border-input))" opacity=".6" />
      <path d="M190 32l2.5 6 6 2.5-6 2.5-2.5 6-2.5-6-6-2.5 6-2.5z" fill="rgb(var(--color-accent))" className="kairos-spark" />
      <path d="M52 112l1.5 3.5 3.5 1.5-3.5 1.5-1.5 3.5-1.5-3.5-3.5-1.5 3.5-1.5z" fill="#3B9EFF" opacity=".7" />
    </svg>
  )
}
