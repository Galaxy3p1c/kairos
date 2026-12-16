import { useId } from 'react'
import { cn } from '../../utils/helpers'

/** Marca de Kairos: una K dentro del arco del tiempo, con el «instante» como punto de luz. */
export function KairosMark({ className, animated = false }: { className?: string; animated?: boolean }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg viewBox="0 0 100 100" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={`km-${id}`} x1="14" y1="86" x2="86" y2="14" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#00D4AA" />
          <stop offset="1" stopColor="#3B9EFF" />
        </linearGradient>
      </defs>
      <path
        d="M71.2 15.9A40 40 0 1 0 84.1 28.8"
        stroke={`url(#km-${id})`}
        strokeWidth="5"
        strokeLinecap="round"
        opacity=".5"
        className={animated ? 'kairos-arc' : undefined}
      />
      <path
        d="M36 29v42M41.5 50 62 31.5M41.5 50 64 70.5"
        stroke={`url(#km-${id})`}
        strokeWidth="9.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="77.5" cy="22.5" r="6.5" fill="#7CF5D6" className={animated ? 'kairos-spark' : undefined} />
    </svg>
  )
}

/** Icono de la app (marca sobre fondo redondeado). */
export function KairosAppIcon({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'rounded-[22%] bg-gradient-to-br from-[#1A2330] to-[#07090D] ring-1 ring-white/10 flex items-center justify-center shadow-lg',
        className
      )}
    >
      <KairosMark className="w-[78%] h-[78%]" />
    </div>
  )
}

/** Logotipo: marca + nombre. */
export function KairosWordmark({ className, suffix }: { className?: string; suffix?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2 select-none', className)}>
      <KairosMark className="h-[1.6em] w-[1.6em]" />
      <span className="font-semibold tracking-tight text-text">Kairos</span>
      {suffix && <span className="font-medium text-accent">{suffix}</span>}
    </span>
  )
}
