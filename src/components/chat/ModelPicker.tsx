import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Loader2, Search, Sparkles } from 'lucide-react'
import { cn } from '../../utils/helpers'
import { useAppStore } from '../../stores/appStore'
import { useModels } from '../../hooks/useProviders'
import { setConversationModel } from '../../utils/tauri'
import { useToast } from '../ui/Toast'
import type { Provider } from '../../types'

/** Nombre legible de un modelo a partir de su id (claude-sonnet-5-5 → Claude Sonnet 5.5). */
export function prettyModel(id: string) {
  const base = id.split('/').pop() ?? id
  return base
    .replace(/-(\d+)-(\d+)(?=$|-)/g, ' $1.$2')
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

interface Props {
  providerId: string | null
  modelId: string | null
  disabled?: boolean
}

/** Selector de proveedor y modelo de la barra de prompts. */
export function ModelPicker({ providerId, modelId, disabled }: Props) {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const providers = useAppStore((s) => s.providers).filter((p) => p.enabled)
  const current = providers.find((p) => p.id === providerId)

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

  useEffect(() => {
    if (!open) setFilter('')
  }, [open])

  // ⌘/ abre el selector.
  useEffect(() => {
    const toggle = () => !disabled && setOpen((o) => !o)
    window.addEventListener('kairos:open-model-picker', toggle)
    return () => window.removeEventListener('kairos:open-model-picker', toggle)
  }, [disabled])

  return (
    <div ref={ref} className="cb-anchor relative min-w-[5rem]">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-surface-elevated hover:text-text transition-colors min-w-0 max-w-full',
          open && 'bg-surface-elevated text-text'
        )}
        title={modelId ? `${prettyModel(modelId)}${current ? ` · ${current.name}` : ''} — cambiar de modelo` : 'Cambiar de modelo'}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <Sparkles className="h-3.5 w-3.5 text-accent flex-shrink-0" />
        <span className="truncate min-w-0 max-w-[260px]">
          {modelId ? prettyModel(modelId) : 'Elegir modelo'}
          {current && <span className="text-text-muted/70"> · {current.name}</span>}
        </span>
        <ChevronDown className={cn('h-3 w-3 flex-shrink-0 transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="absolute bottom-full left-0 mb-2 w-80 max-h-[420px] flex flex-col rounded-xl border border-border bg-surface shadow-xl z-50 animate-in overflow-hidden">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-border">
            <Search className="h-3.5 w-3.5 text-text-muted" />
            <input
              autoFocus
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Buscar modelo…"
              className="flex-1 bg-transparent text-sm text-text outline-none placeholder:text-text-muted"
            />
          </div>
          <div className="overflow-y-auto py-1" role="listbox">
            {providers.length === 0 && (
              <div className="px-3 py-4 text-sm text-text-muted">Añade un proveedor en Configuración.</div>
            )}
            {providers.map((p) => (
              <ProviderGroup
                key={p.id}
                provider={p}
                filter={filter}
                selected={p.id === providerId ? modelId : null}
                onPicked={() => setOpen(false)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function ProviderGroup({
  provider,
  filter,
  selected,
  onPicked,
}: {
  provider: Provider
  filter: string
  selected: string | null
  onPicked: () => void
}) {
  const { models, isLoading, error } = useModels(provider.id)
  const { error: toastError } = useToast()
  const q = filter.trim().toLowerCase()
  const list = models
    .filter((m) => m.enabled !== false)
    .filter((m) => !q || `${m.id} ${m.displayName ?? ''}`.toLowerCase().includes(q))

  const pick = async (modelId: string) => {
    const { activeConversationId, updateConversation, setSelectedProvider, setSelectedModel } = useAppStore.getState()
    try {
      if (activeConversationId) {
        await setConversationModel(activeConversationId, provider.id, modelId)
        updateConversation(activeConversationId, { providerId: provider.id, modelId })
      }
      // También queda como modelo por defecto para las conversaciones nuevas.
      setSelectedProvider(provider.id)
      setSelectedModel(modelId)
      onPicked()
    } catch (err) {
      toastError('No se pudo cambiar de modelo', err instanceof Error ? err.message : String(err))
    }
  }

  if (q && !isLoading && list.length === 0) return null

  return (
    <div className="py-1">
      <div className="px-3 pt-1 pb-1 text-[11px] font-medium uppercase tracking-wide text-text-muted">{provider.name}</div>
      {isLoading && (
        <div className="flex items-center gap-2 px-3 py-1.5 text-xs text-text-muted">
          <Loader2 className="h-3 w-3 animate-spin" /> Cargando modelos…
        </div>
      )}
      {!!error && !isLoading && <div className="px-3 py-1.5 text-xs text-danger">No se pudieron cargar los modelos</div>}
      {list.map((m) => (
        <button
          key={m.id}
          type="button"
          role="option"
          aria-selected={selected === m.id}
          onClick={() => pick(m.id)}
          className={cn(
            'w-full flex items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-surface-elevated transition-colors',
            selected === m.id ? 'text-text' : 'text-text-muted'
          )}
        >
          <span className="flex-1 min-w-0">
            <span className="block truncate">{m.displayName || prettyModel(m.id)}</span>
            <span className="block truncate font-mono text-[11px] text-text-muted/70">{m.id}</span>
          </span>
          {selected === m.id && <Check className="h-4 w-4 text-accent flex-shrink-0" />}
        </button>
      ))}
    </div>
  )
}
