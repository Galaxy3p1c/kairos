import { cn } from '../../utils/helpers'

/**
 * Cuervo de Kairos Code en pixel art. Cada carácter es un píxel:
 * P cuerpo · D ala · T cola · K ojo · B pico · F patas.
 */
const SPRITE = `
....P.P........
....PPPPP......
...PPPPPPP.....
...PPPPKPPBB...
..PPPPPKPPBBBB.
..PPPPPPPPB....
..PPPPPPPPP....
.DDDDDPPPPP....
DDDDDDPPPPP....
TTDDDDPPPPP....
.T.PPPPPPPP....
....F...F......
....FF..FF.....
`

const COLORS: Record<string, string> = {
  P: '#8b5cf6',
  D: '#6d28d9',
  T: '#5b21b6',
  K: '#1e0b3a',
  B: '#3b0764',
  F: '#3b0764',
}

type Pixel = { x: number; y: number; c: string }

const PIXELS: Pixel[] = SPRITE.trim()
  .split('\n')
  .flatMap((row, y) => [...row].map((c, x) => ({ x, y, c })))
  .filter((p) => p.c in COLORS)

const draw = (filter: (p: Pixel) => boolean) =>
  PIXELS.filter(filter).map((p) => (
    // 1.02 para que no se vean costuras entre píxeles al escalar
    <rect key={`${p.x}-${p.y}`} x={p.x} y={p.y} width="1.02" height="1.02" fill={COLORS[p.c]} />
  ))

/** Mascota de Kairos Code: cuervo morado de cuadrados que salta, parpadea y aletea. */
export function RavenMascot({ className }: { className?: string }) {
  return (
    <svg
      viewBox="-2 -3 19 18"
      className={cn('raven-px overflow-visible', className)}
      shapeRendering="crispEdges"
      role="img"
      aria-label="Cuervo de Kairos"
    >
      {/* sombra */}
      <rect className="raven-px-shadow" x="2" y="13.4" width="10" height="0.8" fill="#000" opacity=".35" />

      {/* destellos */}
      <rect className="raven-px-spark raven-px-spark-a" x="14" y="0" width="1" height="1" fill="#c4b5fd" />
      <rect className="raven-px-spark raven-px-spark-b" x="0" y="2" width="1" height="1" fill="#a78bfa" />

      <g className="raven-px-body">
        {draw((p) => p.c !== 'D' && p.c !== 'K')}
        <g className="raven-px-wing">{draw((p) => p.c === 'D')}</g>
        <g className="raven-px-eye">{draw((p) => p.c === 'K')}</g>
      </g>
    </svg>
  )
}
