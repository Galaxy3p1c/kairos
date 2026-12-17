import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Gauge, X, Info, ExternalLink } from 'lucide-react'
import { cn } from '../../utils/helpers'
import { getUsage, getProviderCredits, openExternal, conversationContext } from '../../utils/tauri'
import { useSettings } from '../../hooks'
import { useAppStore } from '../../stores/appStore'
import type { Limit, ProviderUsage } from '../../types'

/** 12 345 → «12,3 k» */
export function formatTokens(n?: number | null): string {
  if (n == null) return '—'
  if (n >= 1_000_000) return `${(n / 1_000_000).toLocaleString('es', { maximumFractionDigits: 1 })} M`
  if (n >= 10_000) return `${Math.round(n / 1000).toLocaleString('es')} k`
  if (n >= 1000) return `${(n / 1000).toLocaleString('es', { maximumFractionDigits: 1 })} k`
  return n.toLocaleString('es')
}

/** Texto para el momento de renovación de un límite. */
function formatReset(reset?: string | null): string | null {
  if (!reset) return null
  const t = Date.parse(reset)
  if (!Number.isNaN(t)) {
    const secs = Math.round((t - Date.now()) / 1000)
    if (secs <= 0) return 'ya renovado'
    if (secs < 60) return `se renueva en ${secs} s`
    if (secs < 3600) return `se renueva en ${Math.round(secs / 60)} min`
    return `se renueva a las ${new Date(t).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}`
  }
  return `se renueva en ${reset}`
}

/** Dónde consultar el saldo de los proveedores que no lo informan por API. */
const BILLING_URLS: Record<string, string> = {
  anthropic: 'https://console.anthropic.com/settings/billing',
  openai: 'https://platform.openai.com/settings/organization/billing/overview',
  google: 'https://aistudio.google.com/usage',
}

const pct = (l?: Limit | null) =>
  l?.limit && l.remaining != null ? Math.max(0, Math.min(1, l.remaining / l.limit)) : null

/** Color según lo que queda. */
const tone = (p: number | null) =>
  p == null ? 'text-text-muted' : p < 0.1 ? 'text-danger' : p < 0.3 ? 'text-warning' : 'text-accent'

function Bar({ value }: { value: number | null }) {
  return (
    <div className="h-1.5 rounded-full bg-border-input overflow-hidden">
      <div
        className={cn('h-full rounded-full transition-all duration-500',
          value == null ? 'bg-transparent' : value < 0.1 ? 'bg-danger' : value < 0.3 ? 'bg-warning' : 'bg-accent')}
        style={{ width: `${(value ?? 0) * 100}%` }}
      />
    </div>
  )
}

function LimitRow({ label, limit }: { label: string; limit?: Limit | null }) {
  if (!limit || (limit.limit == null && limit.remaining == null)) return null
  const p = pct(limit)
  const reset = formatReset(limit.reset)
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between text-xs">
        <span className="text-text">{label}</span>
        <span className={tone(p)}>
          {formatTokens(limit.remaining)} {limit.limit != null && <span className="text-text-muted">de {formatTokens(limit.limit)}</span>}
        </span>
      </div>
      <Bar value={p} />
      {reset && <div className="text-[11px] text-text-muted">{reset}</div>}
    </div>
  )
}

function ProviderSection({ usage }: { usage: ProviderUsage }) {
  const isOpenRouter = usage.providerType === 'openrouter'
  const { data: credits } = useQuery({
    queryKey: ['credits', usage.providerId],
    queryFn: () => getProviderCredits(usage.providerId),
    enabled: isOpenRouter,
    staleTime: 30_000,
  })
  const rl = usage.rateLimits
  return (
    <section className="space-y-3">
      <div className="text-xs font-medium uppercase tracking-wider text-text-muted">{usage.providerName}</div>
      {credits && (
        <div className="space-y-1">
          <div className="flex items-baseline justify-between text-xs">
            <span className="text-text">Créditos</span>
            <span className={tone(credits.limit ? (credits.remaining ?? 0) / credits.limit : null)}>
              {credits.remaining != null ? `$${credits.remaining.toFixed(2)} restantes` : `$${(credits.used ?? 0).toFixed(2)} usados`}
            </span>
          </div>
          {credits.limit != null && <Bar value={credits.remaining != null ? credits.remaining / credits.limit : null} />}
          {credits.limit == null && <div className="text-[11px] text-text-muted">Esta clave no tiene límite de gasto</div>}
        </div>
      )}
      {rl ? (
        <>
          <LimitRow label="Tokens por minuto" limit={rl.tokens} />
          <LimitRow label="Tokens de entrada por minuto" limit={rl.inputTokens} />
          <LimitRow label="Tokens de salida por minuto" limit={rl.outputTokens} />
          <LimitRow label="Peticiones por minuto" limit={rl.requests} />
        </>
      ) : (
        <p className="text-xs text-text-muted">
          {usage.providerType === 'google' || usage.providerType === 'ollama'
            ? 'Este proveedor no informa sus límites.'
            : 'Envía un mensaje para ver los límites que informa el proveedor.'}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-lg bg-surface px-3 py-2">
          <div className="text-text-muted">Hoy</div>
          <div className="text-text font-medium">{formatTokens(usage.tokensToday)} tokens</div>
        </div>
        <div className="rounded-lg bg-surface px-3 py-2">
          <div className="text-text-muted">Este mes</div>
          <div className="text-text font-medium">{formatTokens(usage.tokensMonth)} tokens</div>
        </div>
      </div>
    </section>
  )
}

/** Indicador compacto de lo que queda + panel con el detalle. */
export function UsageIndicator({ conversationId, providerId }: { conversationId?: string | null; providerId?: string | null }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const show = () => setOpen(true)
    window.addEventListener('kairos:open-usage', show)
    return () => window.removeEventListener('kairos:open-usage', show)
  }, [])
  const ref = useRef<HTMLDivElement>(null)
  const { settings, updateSettings } = useSettings()
  const { data } = useQuery({
    queryKey: ['usage', conversationId ?? null],
    queryFn: () => getUsage(conversationId),
    refetchInterval: open ? 15_000 : 60_000,
  })
  const { data: ctx } = useQuery({
    queryKey: ['context', conversationId ?? null, settings.contextLimit, settings.autocompactPercent, settings.autoCompact],
    queryFn: () => conversationContext(conversationId!),
    enabled: open && !!conversationId,
  })
  const [limitInput, setLimitInput] = useState('')
  useEffect(() => {
    setLimitInput(settings.monthlyTokenLimit ? String(settings.monthlyTokenLimit) : '')
  }, [settings.monthlyTokenLimit])

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [open])

  const current = data?.providers.find((p) => p.providerId === providerId) ?? data?.providers[0]

  // Qué se muestra en el indicador: límite mensual propio > límite por minuto del proveedor > consumo.
  let value: number | null = null
  let label = ''
  let scope = ''
  if (data && data.monthlyLimit > 0) {
    value = Math.max(0, Math.min(1, (data.monthlyRemaining ?? 0) / data.monthlyLimit))
    scope = 'restante este mes'
  } else if (current?.rateLimits?.tokens || current?.rateLimits?.inputTokens) {
    value = pct(current.rateLimits.tokens ?? current.rateLimits.inputTokens)
    scope = 'restante por minuto'
  } else if (data) {
    label = `${formatTokens(data.tokensMonth)} este mes`
  }

  // Saldo de la cuenta (solo OpenRouter lo informa con una API key).
  const { data: credits } = useQuery({
    queryKey: ['credits', current?.providerId],
    queryFn: () => getProviderCredits(current!.providerId),
    enabled: current?.providerType === 'openrouter',
    staleTime: 30_000,
  })
  const balance = credits?.remaining ?? null
  const balancePct = credits?.limit && credits.remaining != null ? credits.remaining / credits.limit : null
  const billingUrl = BILLING_URLS[current?.providerType ?? '']

  const saveLimit = () => {
    const n = Math.max(0, Math.round(Number(limitInput.replace(/[^\d]/g, '')) || 0))
    if (n !== (settings.monthlyTokenLimit ?? 0)) updateSettings({ monthlyTokenLimit: n })
  }

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-3 px-2 py-1 rounded-md hover:bg-surface-elevated transition-colors"
        aria-expanded={open}
        aria-label="Uso y límites"
        title="Uso y límites"
      >
        {value != null ? (
          <span className="flex items-center gap-2">
            <span className="w-20 h-2 rounded-full bg-border-input overflow-hidden">
              <span
                className={cn('block h-full rounded-full transition-all duration-500',
                  value < 0.1 ? 'bg-danger' : value < 0.3 ? 'bg-warning' : 'bg-accent')}
                style={{ width: `${value * 100}%` }}
              />
            </span>
            <span className={cn('font-medium tabular-nums', tone(value))}>{Math.round(value * 100)}%</span>
            <span className="text-text-muted">{scope}</span>
          </span>
        ) : (
          label && <span className="text-text-muted">{label}</span>
        )}
        {balance != null && (
          <span className="flex items-center gap-1 border-l border-border pl-3">
            <span className={cn('font-medium tabular-nums', tone(balancePct ?? 1))}>${balance.toFixed(2)}</span>
            <span className="text-text-muted">saldo</span>
          </span>
        )}
      </button>

      {open && (
        <div
          className="absolute bottom-full right-0 mb-2 w-80 max-h-[70vh] overflow-y-auto rounded-xl border border-border bg-surface-elevated shadow-2xl p-4 space-y-5 z-50 animate-in"
          role="dialog"
          aria-label="Uso y límites"
        >
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 text-accent" />
            <span className="font-medium text-text text-sm">Uso y límites</span>
            <button onClick={() => setOpen(false)} className="ml-auto p-1 text-text-muted hover:text-text" aria-label="Cerrar">
              <X className="h-4 w-4" />
            </button>
          </div>

          <section className="space-y-2">
            <div className="text-xs font-medium uppercase tracking-wider text-text-muted">Tu límite mensual</div>
            {data && data.monthlyLimit > 0 ? (
              <>
                <div className="flex items-baseline justify-between text-xs">
                  <span className="text-text">{formatTokens(data.tokensMonth)} usados</span>
                  <span className={tone(value)}>{formatTokens(data.monthlyRemaining)} restantes</span>
                </div>
                <Bar value={value} />
              </>
            ) : (
              <p className="text-xs text-text-muted">
                Este mes llevas {formatTokens(data?.tokensMonth ?? 0)} tokens. Fija un límite para ver cuánto te queda.
              </p>
            )}
            <div className="flex items-center gap-2">
              <input
                value={limitInput}
                onChange={(e) => setLimitInput(e.target.value)}
                onBlur={saveLimit}
                onKeyDown={(e) => e.key === 'Enter' && saveLimit()}
                inputMode="numeric"
                placeholder="Sin límite (p. ej. 2000000)"
                className="flex-1 min-w-0 bg-surface border border-border-input rounded-lg px-2.5 py-1.5 text-xs text-text placeholder:text-text-muted focus:outline-none focus:border-accent"
                aria-label="Límite mensual de tokens"
              />
              <span className="text-xs text-text-muted">tokens</span>
            </div>
          </section>

          {current && <ProviderSection usage={current} />}

          {data?.conversation && (
            <section className="space-y-2">
              <div className="text-xs font-medium uppercase tracking-wider text-text-muted">Esta conversación</div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg bg-surface px-3 py-2">
                  <div className="text-text-muted">Contexto actual</div>
                  <div className="text-text font-medium">
                    {formatTokens(data.conversation.contextTokens)}
                    {ctx && <span className="text-text-muted font-normal"> / {formatTokens(ctx.window)}</span>}
                  </div>
                </div>
                <div className="rounded-lg bg-surface px-3 py-2">
                  <div className="text-text-muted">Total gastado</div>
                  <div className="text-text font-medium">{formatTokens(data.conversation.totalTokens)}</div>
                </div>
              </div>
              {ctx && ctx.window > 0 && (() => {
                const pct = Math.min(100, Math.round((ctx.used / ctx.window) * 100))
                const at = Math.round(ctx.autocompactAt * 100)
                return (
                  <div>
                    <div className="relative h-1.5 rounded-full bg-border-input overflow-hidden">
                      <div className={cn('h-full rounded-full', pct >= at ? 'bg-warning' : 'bg-accent')} style={{ width: `${pct}%` }} />
                      {ctx.autoCompact && <div className="absolute top-0 h-full w-px bg-text-muted" style={{ left: `${at}%` }} />}
                    </div>
                    <p className="mt-1 text-[11px] text-text-muted">
                      {pct} % del {ctx.limit && ctx.limit < ctx.modelWindow ? 'límite' : 'contexto del modelo'}
                      {ctx.autoCompact ? ` · compacta al ${at} %` : ' · autocompact desactivado'}
                      {' · '}
                      <button className="underline hover:text-text" onClick={() => { setOpen(false); useAppStore.getState().openSettings('general') }}>ajustar</button>
                    </p>
                  </div>
                )
              })()}
            </section>
          )}

          {balance == null && billingUrl && (
            <button
              onClick={() => openExternal(billingUrl).catch(() => {})}
              className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs text-text hover:bg-surface transition-colors"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Ver saldo en la consola de {current?.providerName}
            </button>
          )}

          <p className="flex gap-1.5 text-[11px] text-text-muted leading-relaxed">
            <Info className="h-3.5 w-3.5 flex-shrink-0 mt-px" />
            Con una API key, los proveedores solo informan sus límites por minuto. El saldo de tu plan se consulta en su consola web.
          </p>
        </div>
      )}
    </div>
  )
}
