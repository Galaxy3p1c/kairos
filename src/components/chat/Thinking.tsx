import { useEffect, useState } from 'react'

/**
 * Lo que se ve mientras Kairos piensa: una sola línea discreta (sin burbuja) con tres
 * puntos y un texto que brilla. Tras unos segundos muestra cuánto lleva.
 */
export function ThinkingIndicator({ label = 'Pensando' }: { label?: string }) {
  const [seconds, setSeconds] = useState(0)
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
      <span className="shimmer-text font-medium">{label}</span>
      {seconds >= 4 && <span className="text-xs tabular-nums text-text-muted">{seconds} s</span>}
    </div>
  )
}
