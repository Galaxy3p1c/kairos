import { create } from 'zustand'
import { ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { X, CheckCircle, AlertCircle, Info, AlertTriangle, Loader2 } from 'lucide-react'
import { cn } from '../../utils/helpers'

export type ToastType = 'success' | 'error' | 'warning' | 'info' | 'loading'

export interface Toast {
  id: string
  type: ToastType
  title: string
  message?: string
  /** Milisegundos (0 = no se cierra solo). Los de carga no caducan hasta que cambian. */
  duration?: number
  action?: {
    label: string
    onClick: () => void
  }
}

interface ToastState {
  toasts: Toast[]
  add: (toast: Omit<Toast, 'id'>) => string
  update: (id: string, patch: Partial<Omit<Toast, 'id'>>) => void
  remove: (id: string) => void
}

const typeIcons: Record<ToastType, ReactNode> = {
  success: <CheckCircle className="h-5 w-5 text-success" />,
  error: <AlertCircle className="h-5 w-5 text-danger" />,
  warning: <AlertTriangle className="h-5 w-5 text-warning" />,
  info: <Info className="h-5 w-5 text-accent" />,
  loading: <Loader2 className="h-5 w-5 text-accent animate-spin" />,
}

const typeAccent: Record<ToastType, string> = {
  success: 'border-l-success',
  error: 'border-l-danger',
  warning: 'border-l-warning',
  info: 'border-l-accent',
  loading: 'border-l-accent',
}

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  add: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
    set((state) => ({ toasts: [...state.toasts, { ...toast, id }] }))
    return id
  },
  update: (id, patch) => set((state) => ({ toasts: state.toasts.map((t) => (t.id === id ? { ...t, ...patch } : t)) })),
  remove: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
}))

/**
 * Aviso de una operación larga: «cargando» y luego éxito o error en el mismo aviso.
 * toastPromise(instalar(), { loading: 'Instalando…', success: 'Instalada', error: (e) => String(e) })
 */
export function toastPromise<T>(
  promise: Promise<T>,
  msgs: { loading: string; success: string | ((value: T) => string); error: string | ((err: unknown) => string) }
): Promise<T> {
  const { add, update } = useToastStore.getState()
  const id = add({ type: 'loading', title: msgs.loading })
  promise.then(
    (v) => update(id, { type: 'success', title: typeof msgs.success === 'function' ? msgs.success(v) : msgs.success }),
    (e) => update(id, { type: 'error', title: typeof msgs.error === 'function' ? msgs.error(e) : msgs.error })
  )
  return promise
}

/** Cuántos avisos se ven a la vez (los demás esperan su turno). */
const VISIBLE = 3
const GAP = 8

/**
 * Pila de avisos abajo a la derecha: el más nuevo delante y los anteriores asomando
 * detrás, más pequeños. Al pasar el ratón la pila se abre en lista y los tiempos se paran.
 */
export function ToastContainer() {
  const { toasts, remove } = useToastStore()
  const [expanded, setExpanded] = useState(false)
  const [heights, setHeights] = useState<Record<string, number>>({})
  const visible = toasts.slice(-VISIBLE).reverse() // [0] = el más nuevo

  const setHeight = useCallback((id: string, h: number) => {
    setHeights((prev) => (prev[id] === h ? prev : { ...prev, [id]: h }))
  }, [])

  // Si no queda ninguno, la pila vuelve a cerrarse.
  useEffect(() => {
    if (toasts.length === 0) setExpanded(false)
  }, [toasts.length])

  const frontHeight = heights[visible[0]?.id] ?? 72
  const stackHeight = expanded
    ? visible.reduce((sum, t) => sum + (heights[t.id] ?? 72) + GAP, 0)
    : frontHeight + Math.max(0, visible.length - 1) * 10

  return (
    <div
      className="fixed bottom-4 right-4 z-50 w-[360px] max-w-[calc(100vw-2rem)]"
      style={{ height: visible.length ? stackHeight : 0, transition: 'height 250ms var(--motion-ease)' }}
      onMouseEnter={() => setExpanded(true)}
      onMouseLeave={() => setExpanded(false)}
      onFocus={() => setExpanded(true)}
      onBlur={() => setExpanded(false)}
      aria-live="polite"
      aria-label="Avisos"
    >
      {visible.map((toast, i) => {
        let y = 0
        if (expanded) for (let k = 0; k < i; k++) y += (heights[visible[k].id] ?? 72) + GAP
        else y = i * 10
        const scale = expanded ? 1 : 1 - i * 0.05
        return (
          <ToastItem
            key={toast.id}
            toast={toast}
            onClose={() => remove(toast.id)}
            onHeight={(h) => setHeight(toast.id, h)}
            paused={expanded}
            front={i === 0}
            style={{
              transform: `translateY(-${y}px) scale(${scale})`,
              opacity: expanded || i === 0 ? 1 : 1 - i * 0.25,
              zIndex: VISIBLE - i,
            }}
          />
        )
      })}
    </div>
  )
}

function ToastItem({
  toast,
  onClose,
  onHeight,
  paused,
  front,
  style,
}: {
  toast: Toast
  onClose: () => void
  onHeight: (h: number) => void
  paused: boolean
  front: boolean
  style: React.CSSProperties
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [leaving, setLeaving] = useState(false)
  const close = useCallback(() => {
    setLeaving(true)
    setTimeout(onClose, 160)
  }, [onClose])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => onHeight(el.offsetHeight))
    ro.observe(el)
    onHeight(el.offsetHeight)
    return () => ro.disconnect()
  }, [onHeight])

  // El tiempo restante se conserva al pausar (ratón encima) y sigue al quitarlo.
  const remaining = useRef(toast.duration ?? 5000)
  useEffect(() => {
    remaining.current = toast.type === 'loading' ? 0 : toast.duration ?? (toast.type === 'error' ? 7000 : 4500)
  }, [toast.type, toast.duration])
  useEffect(() => {
    if (paused || remaining.current === 0 || toast.type === 'loading') return
    const start = Date.now()
    const timer = setTimeout(close, remaining.current)
    return () => {
      clearTimeout(timer)
      remaining.current = Math.max(800, remaining.current - (Date.now() - start))
    }
  }, [paused, toast.type, close])

  // Deslizar a la derecha para descartar.
  const drag = useRef<{ x: number; dx: number } | null>(null)
  const [dx, setDx] = useState(0)

  return (
    <div
      ref={ref}
      className={cn(
        'toast-item pointer-events-auto absolute bottom-0 right-0 w-full origin-bottom',
        'flex items-start gap-3 rounded-xl border border-border border-l-4 bg-surface-elevated p-4 shadow-lg',
        typeAccent[toast.type],
        leaving ? 'toast-out' : 'toast-in'
      )}
      style={{
        ...style,
        transform: `${style.transform ?? ''} translateX(${dx}px)`,
        transition: drag.current ? 'none' : 'transform 250ms var(--motion-ease), opacity 250ms var(--motion-ease)',
      }}
      role={toast.type === 'error' ? 'alert' : 'status'}
      aria-hidden={!front && !paused ? true : undefined}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button')) return
        drag.current = { x: e.clientX, dx: 0 }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        if (!drag.current) return
        drag.current.dx = Math.max(0, e.clientX - drag.current.x)
        setDx(drag.current.dx)
      }}
      onPointerUp={() => {
        const moved = drag.current?.dx ?? 0
        drag.current = null
        if (moved > 80) close()
        else setDx(0)
      }}
    >
      <div className="flex-shrink-0 mt-0.5">{typeIcons[toast.type]}</div>
      <div className="flex-1 min-w-0">
        <p className="font-medium text-text">{toast.title}</p>
        {toast.message && <p className="mt-1 text-sm text-text-muted break-words">{toast.message}</p>}
        {toast.action && (
          <button
            onClick={() => {
              toast.action?.onClick()
              close()
            }}
            className="mt-2 text-sm font-medium text-accent hover:underline"
          >
            {toast.action.label}
          </button>
        )}
      </div>
      <button
        onClick={close}
        className="flex-shrink-0 text-text-muted hover:text-text p-1 rounded transition-colors"
        aria-label="Cerrar"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}

/** Hook para usar toasts fácilmente */
export function useToast() {
  const add = useToastStore((state) => state.add)
  const remove = useToastStore((state) => state.remove)

  return {
    success: (title: string, message?: string, options?: Partial<Toast>) =>
      add({ type: 'success', title, message, ...options }),
    error: (title: string, message?: string, options?: Partial<Toast>) =>
      add({ type: 'error', title, message, ...options }),
    warning: (title: string, message?: string, options?: Partial<Toast>) =>
      add({ type: 'warning', title, message, ...options }),
    info: (title: string, message?: string, options?: Partial<Toast>) =>
      add({ type: 'info', title, message, ...options }),
    promise: toastPromise,
    remove,
  }
}
