import { cn } from '../../utils/helpers'
import { useAppStore } from '../../stores/appStore'

/** Iniciales (hasta 2) del nombre. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'Tú'
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}

/** Texto claro u oscuro según el fondo. */
function textOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return '#07090D'
  const n = parseInt(m[1], 16)
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
  return lum > 0.6 ? '#07090D' : '#FFFFFF'
}

const SIZES = {
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  xl: 'h-24 w-24 text-3xl',
}

/** Avatar del usuario según su perfil (foto o iniciales sobre su color). */
export function UserAvatar({
  size = 'sm',
  className,
  override,
}: {
  size?: keyof typeof SIZES
  className?: string
  /** Para la vista previa mientras se edita el perfil. */
  override?: { name?: string; avatar?: string; color?: string }
}) {
  const settings = useAppStore((s) => s.settings)
  const name = override?.name ?? settings.userName ?? ''
  const avatar = override?.avatar ?? settings.userAvatar ?? ''
  const color = override?.color ?? settings.userColor ?? '#00d4aa'
  return (
    <div
      className={cn('rounded-full overflow-hidden flex items-center justify-center font-semibold flex-shrink-0 select-none', SIZES[size], className)}
      style={avatar ? undefined : { backgroundColor: color, color: textOn(color) }}
      aria-hidden="true"
    >
      {avatar ? <img src={avatar} alt="" className="h-full w-full object-cover" draggable={false} /> : initials(name)}
    </div>
  )
}
