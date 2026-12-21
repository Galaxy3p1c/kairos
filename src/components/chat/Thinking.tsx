import { useEffect, useState } from 'react'
import { useScramble } from '../../utils/motion'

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
      {seconds >= 4 && <span className="text-xs tabular-nums text-text-muted">{seconds} s</span>}
    </div>
  )
}
