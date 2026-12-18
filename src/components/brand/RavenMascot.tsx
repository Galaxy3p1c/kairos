import { useEffect, useRef, useState } from 'react'
import { cn } from '../../utils/helpers'
import { useAppStore } from '../../stores/appStore'

/**
 * Cuervo de Kairos en pixel art. Cada carácter es un píxel:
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

/**
 * El mismo cuervo de frente (para cuando te mira): W blanco de los ojos · L pecho.
 * Las pupilas se dibujan aparte para que sigan al cursor.
 */
const FRONT_SPRITE = `
......P.P......
.....PPPPP.....
....PPPPPPP....
...PPWWPWWPP...
...PPWWPWWPP...
...PPPBBBPPP...
..DPPPPBPPPPD..
.DDPPLLLLLPPDD.
.DDPLLLLLLLPDD.
.DDPLLLLLLLPDD.
..DPPLLLLLPPD..
.....F...F.....
....FF...FF....
`

Object.assign(COLORS, { W: '#ede9fe', L: '#a78bfa' })

type Pixel = { x: number; y: number; c: string }

const parse = (sprite: string): Pixel[] =>
  sprite
    .trim()
    .split('\n')
    .flatMap((row, y) => [...row].map((c, x) => ({ x, y, c })))
    .filter((p) => p.c in COLORS)

const PIXELS = parse(SPRITE)
const FRONT = parse(FRONT_SPRITE)

/** Dibuja una lista de píxeles («x,y,color»). 1.02 para que no se vean costuras al escalar. */
const px = (list: [number, number, string][], key = '') =>
  list.map(([x, y, fill]) => <rect key={`${key}${x}-${y}`} x={x} y={y} width="1.02" height="1.02" fill={fill} />)

const draw = (filter: (p: Pixel) => boolean, list = PIXELS) => px(list.filter(filter).map((p) => [p.x, p.y, COLORS[p.c]]), list === FRONT ? 'f' : '')

/** Patas al andar (de perfil): dos fotogramas que se alternan. */
const STEP_A: [number, number, string][] = [[4, 11, '#3b0764'], [8, 11, '#3b0764'], [3, 12, '#3b0764'], [4, 12, '#3b0764'], [8, 12, '#3b0764'], [9, 12, '#3b0764']]
const STEP_B: [number, number, string][] = [[5, 11, '#3b0764'], [7, 11, '#3b0764'], [5, 12, '#3b0764'], [6, 12, '#3b0764'], [7, 12, '#3b0764'], [8, 12, '#3b0764']]

/** Pluma de escribir que sujeta con el pico; la punta toca el borde de la barra. */
const QUILL: [number, number, string][] = [
  [12, 3, '#c4b5fd'], [13, 3, '#c4b5fd'], [12, 4, '#e9d5ff'], [13, 5, '#e2e8f0'], [14, 6, '#e2e8f0'], [14, 7, '#e2e8f0'],
  [15, 8, '#e2e8f0'], [15, 9, '#e2e8f0'], [16, 10, '#e2e8f0'], [16, 11, '#94a3b8'], [17, 12, '#1e293b'],
]
/** Garabatos de tinta que van apareciendo bajo la punta. */
const INK: [number, number, string][] = [[15, 13, '#a78bfa'], [17, 13, '#a78bfa'], [19, 13, '#a78bfa']]

/** Hacia dónde mira de frente: -1, 0 o 1 en horizontal; 0 (arriba) o 1 (abajo) en vertical. */
export type Look = { x: -1 | 0 | 1; y: 0 | 1 }

/** Estados de ánimo: los fija la app según lo que esté pasando. */
export type MascotMood =
  | 'idle'
  | 'typing' // Kairos está escribiendo la respuesta
  | 'working' // ejecutando herramientas
  | 'alert' // espera tu aprobación
  | 'listening' // dictado por voz
  | 'happy' // respuesta terminada
  | 'error'
  | 'sleep' // un rato sin actividad
  | 'party' // easter egg

/** Trucos que hace de vez en cuando (o al pincharle). */
type Trick = 'look' | 'stretch' | 'coffee' | 'peck' | 'flip' | 'heart' | 'caw' | 'wave' | null

const BUBBLE: Partial<Record<MascotMood | NonNullable<Trick>, string>> = {
  alert: '!',
  error: '!?',
  working: '…',
  sleep: 'z',
  heart: '♥',
  caw: '¡cra!',
  wave: 'hola',
  listening: '♪',
}

/** Gorro según la fecha (o la hora). */
function seasonalHat(now = new Date()): 'santa' | 'party' | 'witch' | 'night' | null {
  const m = now.getMonth() + 1
  const d = now.getDate()
  if (m === 12 && d >= 1) return 'santa'
  if (m === 1 && d <= 6) return d === 1 ? 'party' : 'santa'
  if (m === 10 && d >= 25) return 'witch'
  const h = now.getHours()
  if (h >= 1 && h < 6) return 'night'
  return null
}

const HATS: Record<string, [number, number, string][]> = {
  santa: [
    [4, -1, '#dc2626'], [5, -1, '#dc2626'], [6, -1, '#dc2626'], [7, -1, '#dc2626'],
    [5, -2, '#dc2626'], [6, -2, '#dc2626'], [7, -2, '#dc2626'], [8, -2, '#dc2626'],
    [8, -3, '#dc2626'], [9, -3, '#f8fafc'],
    [3, 0, '#f8fafc'], [4, 0, '#f8fafc'], [5, 0, '#f8fafc'], [6, 0, '#f8fafc'], [7, 0, '#f8fafc'], [8, 0, '#f8fafc'],
  ],
  party: [
    [5, -1, '#f59e0b'], [6, -1, '#22d3ee'], [7, -1, '#f59e0b'],
    [5, -2, '#22d3ee'], [6, -2, '#f59e0b'], [6, -3, '#f472b6'], [6, -4, '#fde047'],
  ],
  witch: [
    [2, 0, '#1f2937'], [3, 0, '#1f2937'], [4, 0, '#1f2937'], [5, 0, '#1f2937'], [6, 0, '#1f2937'], [7, 0, '#1f2937'], [8, 0, '#1f2937'], [9, 0, '#1f2937'],
    [4, -1, '#f97316'], [5, -1, '#f97316'], [6, -1, '#f97316'], [7, -1, '#f97316'],
    [5, -2, '#1f2937'], [6, -2, '#1f2937'], [6, -3, '#1f2937'], [7, -4, '#1f2937'],
  ],
  night: [
    [4, 0, '#60a5fa'], [5, 0, '#60a5fa'], [6, 0, '#60a5fa'], [7, 0, '#60a5fa'],
    [3, -1, '#60a5fa'], [4, -1, '#60a5fa'], [5, -1, '#60a5fa'], [2, -1, '#f8fafc'],
  ],
}

/** Portátil visto de lado, delante del pico. */
const LAPTOP: [number, number, string][] = [
  [17, 6, '#64748b'], [17, 7, '#64748b'], [17, 8, '#64748b'], [17, 9, '#64748b'], [17, 10, '#64748b'],
  [16, 6, '#334155'], [16, 7, '#334155'], [16, 8, '#334155'], [16, 9, '#334155'], [16, 10, '#334155'],
  [11, 11, '#64748b'], [12, 11, '#64748b'], [13, 11, '#64748b'], [14, 11, '#64748b'], [15, 11, '#64748b'], [16, 11, '#64748b'], [17, 11, '#64748b'],
]

const COFFEE: [number, number, string][] = [
  [12, 7, '#f8fafc'], [13, 7, '#f8fafc'], [12, 8, '#f8fafc'], [13, 8, '#f8fafc'], [14, 8, '#f8fafc'], [12, 9, '#f8fafc'], [13, 9, '#f8fafc'],
  [12, 6, '#78350f'], [13, 6, '#78350f'],
]

const CONFETTI: [number, number, string][] = [
  [-1, 1, '#f472b6'], [15, -2, '#fde047'], [1, -3, '#22d3ee'], [16, 3, '#a3e635'], [10, -4, '#f97316'], [-2, 6, '#fde047'], [18, 0, '#f472b6'],
]

/**
 * Mascota de Kairos: cuervo morado de cuadrados. Por defecto salta, parpadea y aletea.
 * Con `live` reacciona a lo que hace la app (escribir, herramientas, dictado…), duerme si no
 * pasa nada, hace trucos de vez en cuando y tiene algún easter egg (pínchale varias veces).
 */
export function RavenMascot({
  className,
  mood: forced,
  live = false,
  perched = false,
  view = 'side',
  facing = 1,
  walking = false,
  look = { x: 0, y: 1 },
  tilt = 0,
}: {
  className?: string
  mood?: MascotMood
  live?: boolean
  /** Posado sobre la barra de escribir: escribe con pluma en vez de con portátil. */
  perched?: boolean
  /** De perfil o de frente (mirándote). */
  view?: 'side' | 'front'
  /** De perfil: 1 mira a la derecha, -1 a la izquierda. */
  facing?: 1 | -1
  /** Está andando por el borde (mueve las patas). */
  walking?: boolean
  look?: Look
  /** De frente: inclina la cabeza (grados) hacia lo que mira. */
  tilt?: number
}) {
  const appMood = useMascotMood(live && !forced)
  const [trick, setTrick] = useState<Trick>(null)
  const [party, setParty] = useState(false)
  const clicks = useRef<number[]>([])
  const trickTimer = useRef<ReturnType<typeof setTimeout>>()
  const mood: MascotMood = party ? 'party' : forced ?? appMood

  const doTrick = (t: Trick, ms = 2200) => {
    clearTimeout(trickTimer.current)
    setTrick(t)
    trickTimer.current = setTimeout(() => setTrick(null), ms)
  }

  // Trucos al azar cuando está tranquilo.
  useEffect(() => {
    if (mood !== 'idle') return
    let t: ReturnType<typeof setTimeout>
    const next = () => {
      t = setTimeout(() => {
        const options: Trick[] = ['look', 'stretch', 'peck', 'look', 'coffee', 'flip']
        doTrick(options[Math.floor(Math.random() * options.length)], 2400)
        next()
      }, 18_000 + Math.random() * 30_000)
    }
    next()
    return () => clearTimeout(t)
  }, [mood])

  // Pedidos desde otras partes de la app (palabras clave, código Konami…).
  useEffect(() => {
    const onEvent = (e: Event) => {
      const what = (e as CustomEvent<string>).detail
      if (what === 'party') {
        setParty(true)
        setTimeout(() => setParty(false), 6000)
      } else if (what) doTrick(what as Trick)
    }
    window.addEventListener('kairos:mascot-trick', onEvent)
    return () => window.removeEventListener('kairos:mascot-trick', onEvent)
  }, [])
  useEffect(() => () => clearTimeout(trickTimer.current), [])

  const onClick = () => {
    const now = Date.now()
    clicks.current = [...clicks.current.filter((t) => now - t < 2000), now]
    if (clicks.current.length >= 5) {
      clicks.current = []
      setParty(true)
      setTimeout(() => setParty(false), 5000)
      return
    }
    const options: Trick[] = ['caw', 'heart', 'flip', 'wave']
    doTrick(options[Math.floor(Math.random() * options.length)], 1600)
  }

  const shown = mood === 'idle' && trick ? trick : null
  const bubble = (shown && BUBBLE[shown]) || BUBBLE[mood] || (trick && ['heart', 'caw', 'wave'].includes(trick) ? BUBBLE[trick] : null)
  const hat = seasonalHat()
  const front = view === 'front'
  const busy = mood === 'typing' || mood === 'working'
  const writing = perched && busy && !walking

  return (
    <svg
      viewBox="-3 -6 23 20"
      className={cn(
        'raven-px overflow-visible select-none',
        `raven-mood-${mood}`,
        shown && `raven-trick-${shown}`,
        perched && 'raven-perched',
        front ? 'raven-front' : 'raven-side',
        walking && 'raven-walking',
        live && 'cursor-pointer',
        className
      )}
      shapeRendering="crispEdges"
      role="img"
      aria-label={MOOD_LABEL[mood]}
      onClick={live ? onClick : undefined}
    >
      <title>{MOOD_LABEL[mood]}</title>
      {/* sombra */}
      <rect className="raven-px-shadow" x="2" y="13.4" width="10" height="0.8" fill="#000" opacity=".35" />

      {/* destellos */}
      <rect className="raven-px-spark raven-px-spark-a" x="14" y="0" width="1" height="1" fill="#c4b5fd" />
      <rect className="raven-px-spark raven-px-spark-b" x="0" y="2" width="1" height="1" fill="#a78bfa" />

      {mood === 'party' && <g className="raven-px-confetti">{px(CONFETTI, 'cf')}</g>}

      {/* Al girarse (de perfil a de frente o de lado) se vuelve a montar y hace la animación de giro. */}
      <g
        key={`${view}${facing}`}
        className="raven-px-turn"
        style={{ transform: `rotate(${front ? tilt : 0}deg)` }}
      >
        {front ? (
          <g className="raven-px-body">
            {draw((p) => p.c !== 'D' && p.c !== 'W', FRONT)}
            <g className="raven-px-wing">{draw((p) => p.c === 'D', FRONT)}</g>
            <g className="raven-px-eye raven-px-eyes">
              {draw((p) => p.c === 'W', FRONT)}
              {/* Pupilas: se deslizan hacia donde mira (transición suave, no a saltos de píxel). */}
              <rect className="raven-px-pupil" x="6" y="3" width="1.02" height="1.02" fill="#1e0b3a"
                style={{ transform: `translate(${look.x < 0 ? -1 : 0}px, ${look.y}px)` }} />
              <rect className="raven-px-pupil" x="8" y="3" width="1.02" height="1.02" fill="#1e0b3a"
                style={{ transform: `translate(${look.x > 0 ? 1 : 0}px, ${look.y}px)` }} />
            </g>
            {shown === 'coffee' && <g className="raven-px-coffee">{px(COFFEE.map(([x, y, c]) => [x + 3, y, c]), 'cof')}</g>}
            {hat && <g className="raven-px-hat">{px(HATS[hat], 'hat')}</g>}
          </g>
        ) : (
          <g transform={facing < 0 ? 'translate(14 0) scale(-1 1)' : undefined}>
            {busy && !perched && (
              <g className="raven-px-laptop">
                {px(LAPTOP, 'lp')}
                {/* pantalla encendida */}
                <rect className="raven-px-screen" x="16.2" y="6.4" width="0.6" height="4" fill="#4ade80" />
              </g>
            )}
            {writing && <g className="raven-px-ink">{px(INK, 'ink')}</g>}

            <g className="raven-px-body">
              {draw((p) => p.c !== 'D' && p.c !== 'K' && !(walking && p.c === 'F'))}
              {walking && (
                <>
                  <g className="raven-px-step-a">{px(STEP_A, 'sa')}</g>
                  <g className="raven-px-step-b">{px(STEP_B, 'sb')}</g>
                </>
              )}
              <g className="raven-px-wing">{draw((p) => p.c === 'D')}</g>
              <g className="raven-px-eye">{draw((p) => p.c === 'K')}</g>
              {writing && <g className="raven-px-quill">{px(QUILL, 'q')}</g>}
              {/* «manos» tecleando */}
              {busy && !perched && (
                <g className="raven-px-hands">
                  <g className="raven-px-hand-a">{px([[11, 9, '#6d28d9'], [12, 10, '#6d28d9']], 'ha')}</g>
                  <g className="raven-px-hand-b">{px([[11, 9, '#6d28d9'], [12, 9, '#6d28d9']], 'hb')}</g>
                </g>
              )}
              {shown === 'coffee' && <g className="raven-px-coffee">{px(COFFEE, 'cof')}</g>}
              {hat && <g className="raven-px-hat">{px(HATS[hat], 'hat')}</g>}
            </g>
          </g>
        )}
      </g>

      {bubble && (
        <g className="raven-px-bubble">
          <rect x="11" y="-6" width={Math.max(4, bubble.length * 2 + 2)} height="4" rx="0.5" fill="#f8fafc" />
          <rect x="12" y="-2" width="1" height="1" fill="#f8fafc" />
          <text
            x={11 + Math.max(4, bubble.length * 2 + 2) / 2}
            y="-3"
            textAnchor="middle"
            fontSize="3.2"
            fontFamily="ui-monospace, monospace"
            fontWeight="700"
            fill={mood === 'error' || mood === 'alert' ? '#dc2626' : '#3b0764'}
          >
            {bubble}
          </text>
        </g>
      )}
    </svg>
  )
}

const MOOD_LABEL: Record<MascotMood, string> = {
  idle: 'Cuervo de Kairos',
  typing: 'El cuervo está escribiendo la respuesta',
  working: 'El cuervo está trabajando',
  alert: 'El cuervo espera tu aprobación',
  listening: 'El cuervo te escucha',
  happy: '¡Respuesta lista!',
  error: 'Algo salió mal',
  sleep: 'El cuervo se ha dormido',
  party: '¡Fiesta!',
}

/** Calcula el ánimo a partir del estado de la app. */
export function useMascotMood(live: boolean): MascotMood {
  const streaming = useAppStore((s) => s.isStreaming)
  const approval = useAppStore((s) => !!s.toolApproval)
  const working = useAppStore((s) => s.runningToolIds.length > 0)
  const [flash, setFlash] = useState<MascotMood | null>(null)
  const [listening, setListening] = useState(false)
  const [asleep, setAsleep] = useState(false)

  // Reacciones puntuales: respuesta lista, error, dictado.
  useEffect(() => {
    if (!live) return
    let t: ReturnType<typeof setTimeout>
    const onMood = (e: Event) => {
      const m = (e as CustomEvent<string>).detail
      if (m === 'listening' || m === 'listening-off') return setListening(m === 'listening')
      clearTimeout(t)
      setFlash(m as MascotMood)
      t = setTimeout(() => setFlash(null), m === 'error' ? 3500 : 2200)
    }
    window.addEventListener('kairos:mascot', onMood)
    return () => {
      window.removeEventListener('kairos:mascot', onMood)
      clearTimeout(t)
    }
  }, [live])

  // Se duerme tras 2 minutos sin actividad; cualquier tecla o movimiento lo despierta.
  useEffect(() => {
    if (!live) return
    let t: ReturnType<typeof setTimeout>
    const wake = () => {
      setAsleep(false)
      clearTimeout(t)
      t = setTimeout(() => setAsleep(true), 120_000)
    }
    wake()
    const events = ['keydown', 'pointermove', 'pointerdown', 'wheel'] as const
    events.forEach((ev) => window.addEventListener(ev, wake, { passive: true }))
    return () => {
      clearTimeout(t)
      events.forEach((ev) => window.removeEventListener(ev, wake))
    }
  }, [live])

  if (!live) return 'idle'
  if (flash === 'error') return 'error'
  if (approval) return 'alert'
  if (listening) return 'listening'
  if (working) return 'working'
  if (streaming) return 'typing'
  if (flash) return flash
  if (asleep) return 'sleep'
  return 'idle'
}

/** Ancho del cuervo posado (px) y velocidad al andar (px por segundo). */
const PERCH_SIZE = 40
const WALK_SPEED = 45
/** A esta distancia del cursor (px) se gira para mirarlo. */
const NOTICE_DISTANCE = 120

const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/**
 * Cuervo posado sobre el borde de la barra de escribir.
 * - Tranquilo: de frente, parpadea y de vez en cuando se da un paseo por el borde.
 * - Mientras Kairos responde: de perfil, escribiendo con una pluma sobre la barra.
 * - Si el cursor se acerca, se gira y lo sigue con la mirada.
 * Ocupa todo el ancho del borde (`className` lo coloca); solo el cuervo recibe clics.
 */
export function PerchedRaven({ className }: { className?: string }) {
  const mood = useMascotMood(true)
  const track = useRef<HTMLDivElement>(null)
  const bird = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [pos, setPos] = useState<number | null>(null)
  const [walk, setWalk] = useState<{ ms: number; facing: 1 | -1 } | null>(null)
  const [facing, setFacing] = useState<1 | -1>(-1)
  const [near, setNear] = useState(false)
  const [look, setLook] = useState<Look>({ x: 0, y: 1 })
  const [tilt, setTilt] = useState(0)
  const [landed, setLanded] = useState(false)

  // Ancho del borde por el que puede andar.
  useEffect(() => {
    const el = track.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  const max = Math.max(0, width - PERCH_SIZE)
  // Empieza en el extremo derecho y no se sale si la barra se estrecha.
  useEffect(() => {
    if (!width) return
    setPos((p) => (p == null ? max : Math.min(p, max)))
  }, [width, max])

  // Sigue al cursor con la mirada y se gira si se acerca.
  useEffect(() => {
    let frame = 0
    let last: PointerEvent | null = null
    const update = () => {
      frame = 0
      const r = bird.current?.getBoundingClientRect()
      if (!r || !last) return
      const dx = last.clientX - (r.left + r.width / 2)
      const dy = last.clientY - (r.top + r.height / 2)
      setNear(Math.hypot(dx, dy) < NOTICE_DISTANCE)
      setLook({ x: dx < -12 ? -1 : dx > 12 ? 1 : 0, y: dy > 6 ? 1 : 0 })
      // Ladea la cabeza hacia el cursor (como mucho 10°).
      setTilt(Math.max(-10, Math.min(10, dx / 12)))
    }
    const onMove = (e: PointerEvent) => {
      last = e
      if (!frame) frame = requestAnimationFrame(update)
    }
    const onLeave = () => setNear(false)
    window.addEventListener('pointermove', onMove, { passive: true })
    document.addEventListener('mouseleave', onLeave)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', onMove)
      document.removeEventListener('mouseleave', onLeave)
    }
  }, [])

  // Paseos por el borde cuando no hace nada (ni lo estás mirando).
  useEffect(() => {
    if (mood !== 'idle' || near || walk || pos == null || max < 60 || prefersReducedMotion()) return
    const t = setTimeout(() => {
      // A un sitio nuevo, al menos a 40 px del actual.
      let to = Math.round(Math.random() * max)
      if (Math.abs(to - pos) < 40) to = pos > max / 2 ? Math.max(0, pos - 80) : Math.min(max, pos + 80)
      const dir: 1 | -1 = to > pos ? 1 : -1
      setFacing(dir)
      setWalk({ ms: (Math.abs(to - pos) / WALK_SPEED) * 1000, facing: dir })
      setPos(to)
    }, 9_000 + Math.random() * 14_000)
    return () => clearTimeout(t)
  }, [mood, near, walk, pos, max])

  // Por si no llega el fin de la transición (pestaña en segundo plano, distancia 0…).
  useEffect(() => {
    if (!walk) return
    const t = setTimeout(() => setWalk(null), walk.ms + 300)
    return () => clearTimeout(t)
  }, [walk])

  // Saltito al llegar.
  useEffect(() => {
    if (!landed) return
    const t = setTimeout(() => setLanded(false), 500)
    return () => clearTimeout(t)
  }, [landed])

  const busy = mood === 'typing' || mood === 'working'
  // Al ponerse a escribir mira hacia el texto (a la izquierda).
  useEffect(() => {
    if (busy) setFacing(-1)
  }, [busy])

  const walking = !!walk
  const view: 'side' | 'front' = walking || (busy && !near) ? 'side' : 'front'

  return (
    <div ref={track} className={cn('pointer-events-none', className)}>
      <div
        ref={bird}
        className="pointer-events-auto absolute bottom-0 left-0"
        style={{
          width: PERCH_SIZE,
          transform: `translateX(${pos ?? max}px)`,
          transition: walk ? `transform ${Math.round(walk.ms)}ms linear` : 'none',
          visibility: width ? 'visible' : 'hidden',
        }}
        onTransitionEnd={(e) => {
          if (e.target !== e.currentTarget) return
          setWalk(null)
          setLanded(true)
        }}
      >
        <RavenMascot
          live
          perched
          mood={mood}
          view={view}
          facing={walk?.facing ?? facing}
          walking={walking}
          look={near ? look : { x: 0, y: 1 }}
          tilt={near ? tilt : 0}
          className={cn('w-full', landed && 'raven-landed')}
        />
      </div>
    </div>
  )
}

/** Pide a la mascota una reacción (desde cualquier parte de la app). */
export function mascot(mood: 'happy' | 'error' | 'listening' | 'listening-off') {
  window.dispatchEvent(new CustomEvent('kairos:mascot', { detail: mood }))
}

/** Pide un truco concreto (easter eggs). */
export function mascotTrick(trick: 'party' | 'coffee' | 'wave' | 'heart') {
  window.dispatchEvent(new CustomEvent('kairos:mascot-trick', { detail: trick }))
}
