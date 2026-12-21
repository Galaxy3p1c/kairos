import { cn } from '../../utils/helpers'

const DIGITS = '0123456789'

/**
 * Texto con números cuyas cifras ruedan en vertical hasta su nuevo valor (como un contador).
 * Lo que no es una cifra (puntos, comas, «$», espacios) se pinta tal cual.
 */
export function RollingNumber({ value, className }: { value: string; className?: string }) {
  return (
    <span className={cn('inline-flex tabular-nums', className)} aria-label={value}>
      {value.split('').map((ch, i) => {
        const d = DIGITS.indexOf(ch)
        // Las claves cuentan desde la derecha: al crecer el número, las unidades siguen siendo las mismas columnas.
        const key = value.length - i
        if (d < 0) return <span key={`s${key}`} aria-hidden="true">{ch}</span>
        return (
          <span key={`d${key}`} className="rolling-digit" aria-hidden="true">
            <span className="rolling-digit-col" style={{ transform: `translateY(-${d * 10}%)` }}>
              {DIGITS.split('').map((n) => <span key={n}>{n}</span>)}
            </span>
          </span>
        )
      })}
    </span>
  )
}
