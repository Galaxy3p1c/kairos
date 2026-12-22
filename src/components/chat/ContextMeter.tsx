import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Archive, Leaf, X } from 'lucide-react'
import { cn } from '../../utils/helpers'
import { conversationContext } from '../../utils/tauri'
import { compact } from '../../utils/slashCommands'
import { useSettings, CONTEXT_LIMITS } from '../../hooks/useSettings'
import { useAppStore } from '../../stores/appStore'

const fmt = (n: number) =>
  n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, '')}k` : String(n)

/** Los tres tramos del contexto, con colores del tema. */
const PARTS = [
  { key: 'messages', label: 'Conversación', hint: 'Tus mensajes y las respuestas', color: 'bg-accent' },
  { key: 'fixed', label: 'Instrucciones y herramientas', hint: 'Lo que Kairos envía siempre', color: 'bg-text-muted' },
  { key: 'free', label: 'Libre', hint: 'Lo que queda antes del límite', color: 'bg-border-input' },
] as const

/** Barrita de contexto junto a la barra de prompts; al pulsarla muestra cómo se va llenando. */
export function ContextMeter({ conversationId }: { conversationId?: string | null }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const { settings, updateSettings } = useSettings()
  const isStreaming = useAppStore((s) => s.isStreaming)
  // El modo ahorro es de Kairos Code; en el chat no se ofrece.
  const isCode = useAppStore((s) => s.conversations.find((c) => c.id === conversationId)?.mode === 'code')

  const { data: ctx } = useQuery({
    queryKey: ['context', conversationId ?? null, settings.contextLimit, settings.autocompactPercent, settings.autocompactTokens, settings.autoCompact, settings.savingMode],
    queryFn: () => conversationContext(conversationId!),
    enabled: !!conversationId,
  })

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  if (!conversationId || !ctx || ctx.window <= 0) return null

  const used = Math.min(ctx.used, ctx.window)
  // Si se pasó del límite, se recorta todo a la barra (los tramos siempre suman el 100 %).
  const fixed = Math.min(ctx.fixed, used)
  const values = { messages: used - fixed, fixed, free: ctx.window - used }
  const pct = (n: number) => (n / ctx.window) * 100
  const usedPct = Math.round(pct(used))
  const at = Math.round(ctx.autocompactAt * 1000) / 10
  const threshold = ctx.threshold || Math.round(ctx.window * ctx.autocompactAt)
  const untilCompact = Math.max(0, threshold - used)
  const approx = ctx.estimated ? '≈ ' : ''
  const limited = ctx.limit > 0 && ctx.limit < ctx.modelWindow

  const bar = (height: string) => (
    <div className={cn('relative flex w-full overflow-hidden rounded-full bg-border-input', height)}>
      {PARTS.filter((p) => p.key !== 'free').map((p) => (
        <div key={p.key} className={cn('h-full transition-all duration-500', p.color)} style={{ width: `${pct(values[p.key])}%` }} />
      ))}
    </div>
  )

  return (
    <div className="cb-anchor relative flex-shrink-0" ref={ref}>
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-surface-elevated transition-colors"
        aria-expanded={open}
        aria-label={`Contexto: ${usedPct} % usado`}
        title={`Contexto: ${approx}${fmt(used)} de ${fmt(ctx.window)} tokens${ctx.autoCompact ? ` · compacta a los ${fmt(threshold)}` : ''}${ctx.savingMode ? ' · modo ahorro' : ''}`}
      >
        <span className="cb-hide-sm relative w-10">
          {bar('h-1.5')}
          {ctx.autoCompact && (
            <span className="absolute -top-0.5 -bottom-0.5 w-px bg-text-muted" style={{ left: `${at}%` }} aria-hidden="true" />
          )}
        </span>
        <span className={cn('tabular-nums text-[11px]', used >= threshold * 0.9 && ctx.autoCompact ? 'text-warning' : 'text-text-muted')}>
          {usedPct}%
        </span>
        {ctx.savingMode && <Leaf className="h-3 w-3 text-accent" aria-label="Modo ahorro" />}
      </button>

      {open && (
        <div
          className="absolute bottom-full right-0 mb-2 w-72 rounded-xl border border-border bg-surface-elevated shadow-2xl p-4 space-y-4 z-50 animate-in"
          role="dialog"
          aria-label="Contexto"
        >
          <div className="flex items-center">
            <span className="font-medium text-text text-sm">Contexto</span>
            {ctx.savingMode && (
              <span className="flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-[11px] text-accent">
                <Leaf className="h-3 w-3" /> Modo ahorro
              </span>
            )}
            <button onClick={() => setOpen(false)} className="ml-auto p-1 -m-1 text-text-muted hover:text-text" aria-label="Cerrar">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex items-baseline justify-between">
              <span className="text-lg font-semibold text-text tabular-nums">{usedPct} % usado</span>
              <span className="text-xs text-text-muted tabular-nums" title={ctx.estimated ? 'Estimado: el proveedor aún no ha informado del uso desde el último resumen' : undefined}>
                {approx}{fmt(used)} / {fmt(ctx.window)}
              </span>
            </div>
            <div className="relative">
              {bar('h-2')}
              {ctx.autoCompact && (
                <div
                  className="absolute -top-1 -bottom-1 w-0.5 rounded-full bg-text"
                  style={{ left: `${at}%` }}
                  title={`Se compacta a los ${fmt(threshold)} tokens (${at} %)`}
                />
              )}
            </div>
          </div>

          <ul className="space-y-1.5 text-xs">
            {PARTS.map((p) => (
              <li key={p.key} className="flex items-center gap-2" title={p.hint}>
                <span className={cn('h-2.5 w-2.5 rounded-sm flex-shrink-0', p.color)} />
                <span className="text-text">{p.label}</span>
                <span className="ml-auto tabular-nums text-text-muted">{fmt(values[p.key])}</span>
                <span className="w-9 text-right tabular-nums text-text">{Math.round(pct(values[p.key]))}%</span>
              </li>
            ))}
          </ul>

          <p className="text-xs text-text-muted leading-relaxed">
            {used === 0
              ? 'Se llena con cada mensaje. Al acercarse al límite, Kairos resume lo más antiguo para seguir.'
              : ctx.autoCompact
                ? untilCompact > 0
                  ? `Faltan ${fmt(untilCompact)} para que Kairos resuma lo más antiguo (a los ${fmt(threshold)}).`
                  : 'Kairos resumirá lo más antiguo con tu próximo mensaje.'
                : 'Compactar automáticamente está desactivado.'}
          </p>

          {isCode && <button
            onClick={() => updateSettings({ savingMode: !settings.savingMode })}
            className="flex w-full items-center gap-2 rounded-lg border border-border px-3 py-2 text-left text-xs hover:bg-surface transition-colors"
            aria-pressed={!!settings.savingMode}
          >
            <Leaf className={cn('h-3.5 w-3.5 flex-shrink-0', settings.savingMode ? 'text-accent' : 'text-text-muted')} />
            <span className="flex-1">
              <span className="block text-text">Modo ahorro</span>
              <span className="block text-[11px] text-text-muted">Respuestas cortas y resultados antiguos plegados</span>
            </span>
            <span className={cn('rounded-full px-2 py-0.5 text-[11px]', settings.savingMode ? 'bg-accent/15 text-accent' : 'bg-surface text-text-muted')}>
              {settings.savingMode ? 'Activado' : 'Desactivado'}
            </span>
          </button>}

          <div className="flex items-center gap-2 border-t border-border pt-3">
            <label className="text-xs text-text-muted" htmlFor="context-limit">Límite</label>
            <select
              id="context-limit"
              value={settings.contextLimit ?? 0}
              onChange={(e) => updateSettings({ contextLimit: Number(e.target.value) })}
              className="min-w-0 flex-1 rounded-md border border-border-input bg-surface px-2 py-1 text-xs text-text"
            >
              {CONTEXT_LIMITS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.value === 0 ? `Todo (${fmt(ctx.modelWindow)})` : fmt(o.value)}
                </option>
              ))}
            </select>
            <button
              onClick={() => { setOpen(false); compact('') }}
              disabled={isStreaming || used === 0}
              className="flex items-center gap-1 rounded-md bg-surface px-2 py-1 text-xs text-text hover:bg-border disabled:opacity-40 disabled:pointer-events-none transition-colors"
            >
              <Archive className="h-3.5 w-3.5" />
              Compactar
            </button>
          </div>
          {limited && (
            <p className="-mt-2 text-[11px] text-text-muted">El modelo admite hasta {fmt(ctx.modelWindow)}.</p>
          )}
        </div>
      )}
    </div>
  )
}
