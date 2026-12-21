import type { SVGProps } from 'react'
import { cn } from '../../utils/helpers'

type IconProps = Omit<SVGProps<SVGSVGElement>, 'children'> & { size?: number; strokeWidth?: number }

function Base({ on, size = 16, strokeWidth = 1.75, className, children, ...rest }: IconProps & { on: boolean; children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-state={on ? 'on' : 'off'}
      className={cn('morph-icon flex-shrink-0', className)}
      {...rest}
    >
      {children}
    </svg>
  )
}

/** Copiar → copiado: los dos papeles se van girando y entra un círculo con un check que se dibuja. */
export function CopyIcon({ copied, ...props }: IconProps & { copied: boolean }) {
  return (
    <Base on={copied} {...props}>
      <g className="morph-a">
        <rect x="9" y="9" width="12" height="12" rx="2.5" />
        <path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5" />
      </g>
      <g className="morph-b">
        <circle cx="12" cy="12" r="9" />
        <path className="morph-draw" d="M8 12.3l2.7 2.7L16 9.5" />
      </g>
    </Base>
  )
}

/** Descargar → hecho: la flecha deja paso a un check sobre la bandeja. */
export function DownloadIcon({ done, ...props }: IconProps & { done: boolean }) {
  return (
    <Base on={done} {...props}>
      <path d="M4 15v3.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V15" />
      <g className="morph-a">
        <path d="M12 3v12" />
        <path d="M7.5 10.5L12 15l4.5-4.5" />
      </g>
      <g className="morph-b">
        <path className="morph-draw" d="M8 10.5l3 3 5-6" />
      </g>
    </Base>
  )
}
