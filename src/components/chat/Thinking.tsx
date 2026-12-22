import { useEffect, useRef, useState } from 'react'
import { Brain, ChevronRight } from 'lucide-react'
import { useScramble } from '../../utils/motion'
import { cn } from '../../utils/helpers'
import { thoughtFor } from '../../utils/thinking'

/**
 * Lo que se ve mientras Kairos piensa: una sola línea discreta (sin burbuja) con tres
 * puntos y un texto que brilla. Tras unos segundos muestra cuánto lleva.
 */
/** Último estado mostrado: cada ronda de herramientas monta un indicador nuevo y parte de él. */
let lastLabel: string | undefined

export function ThinkingIndicator({ label = 'Pensando' }: { label?: string }) {
  const [seconds, setSeconds] = useState(0)
  // Al cambiar de estado («Pensando» → «Revisando resultados») las letras se desordenan y se asientan.
  const [from] = useState(() => lastLabel)
  const text = useScramble(label, 420, from)
  useEffect(() => {
    lastLabel = label
  }, [label])
  useEffect(() => {
    const start = Date.now()
    const t = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="flex items-center gap-2 py-1 text-sm not-prose" role="status" aria-live="polite">
      <span className="thinking-dots flex items-center gap-[3px]" aria-hidden="true">
        <span /><span /><span />
      </span>
      <span className="shimmer-text font-medium" aria-label={label}>{text}</span>
      {seconds >= 4 && <span className="text-xs tabular-nums text-text-muted" aria-hidden="true">{seconds} s</span>}
    </div>
  )
}

/**
 * Razonamiento del modelo (pensamiento extendido), plegado bajo una línea.
 * Mientras piensa se ve abierto y en directo; al empezar la respuesta se pliega en «Pensó 12 s».
 */
export function Reasoning({ text, ms, live }: { text: string; ms: number; live: boolean }) {
  const [open, setOpen] = useState<boolean | null>(null)
  const [seconds, setSeconds] = useState(0)
  const bodyRef = useRef<HTMLDivElement>(null)
  // Lo medido aquí sirve mientras no llega la duración del backend.
  const [measured, setMeasured] = useState(0)
  useEffect(() => {
    if (!live) return
    const start = Date.now()
    const t = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => {
      clearInterval(t)
      setMeasured(Date.now() - start)
    }
  }, [live])
  // En directo, el texto sigue al final.
  useEffect(() => {
    if (live && bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight
  }, [text, live])
  const expanded = open ?? live
  const label = live ? 'Pensando' : ms > 0 || measured > 0 ? thoughtFor(ms || measured) : 'Razonamiento'
  return (
    <div className="not-prose mb-2">
      <button
        type="button"
        onClick={() => setOpen(!expanded)}
        aria-expanded={expanded}
        className="group flex items-center gap-1.5 rounded-md py-0.5 text-sm text-text-muted hover:text-text transition-colors"
      >
        <Brain className="h-3.5 w-3.5" aria-hidden="true" />
        <span className={cn(live && 'shimmer-text font-medium')}>{label}</span>
        {live && seconds >= 2 && <span className="text-xs tabular-nums" aria-hidden="true">{seconds} s</span>}
        <ChevronRight className={cn('h-3.5 w-3.5 transition-transform duration-200', expanded && 'rotate-90')} aria-hidden="true" />
      </button>
      <div className={cn('reasoning-body grid transition-[grid-template-rows] duration-300 ease-out', expanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}>
        <div className="overflow-hidden">
          <div
            ref={bodyRef}
            className={cn(
              'mt-1 ml-[7px] whitespace-pre-wrap border-l-2 border-border pl-3 text-[13px] leading-relaxed text-text-muted',
              live ? 'max-h-48 overflow-y-auto' : 'max-h-96 overflow-y-auto'
            )}
          >
            {text}
          </div>
        </div>
      </div>
    </div>
  )
}
