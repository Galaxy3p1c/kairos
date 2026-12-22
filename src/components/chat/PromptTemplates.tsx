import { useEffect, useRef, useState } from 'react'
import { BookText, Plus, X } from 'lucide-react'
import { cn } from '../../utils/helpers'
import { useSettings } from '../../hooks'
import { useToast } from '../ui/Toast'
import type { PromptTemplate } from '../../types'

/** Plantillas que se ofrecen hasta que el usuario guarde las suyas. */
const STARTERS: PromptTemplate[] = [
  { name: 'Resumir', text: 'Resume lo siguiente en 5 puntos clave:\n\n' },
  { name: 'Revisar código', text: 'Revisa este código: busca errores, casos que no contempla y mejoras de legibilidad.\n\n' },
  { name: 'Explicar fácil', text: 'Explícamelo como si no supiera nada del tema, con un ejemplo:\n\n' },
  { name: 'Mejorar texto', text: 'Mejora la redacción de este texto sin cambiar su significado ni su tono:\n\n' },
]

/** Botón de la barra de prompts con las plantillas guardadas. */
export function PromptTemplates({ current, disabled }: { current: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const { settings, updateSettings } = useSettings()
  const { success, error } = useToast()
  const saved = settings.promptTemplates ?? []
  const list = saved.length ? saved : STARTERS

  // /plantillas abre el menú.
  useEffect(() => {
    const show = () => setOpen(true)
    window.addEventListener('kairos:open-templates', show)
    return () => window.removeEventListener('kairos:open-templates', show)
  }, [])

  useEffect(() => {
    if (!open) {
      setNaming(false)
      setName('')
      return
    }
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

  const save = async (templates: PromptTemplate[]) => {
    try {
      await updateSettings({ promptTemplates: templates })
      return true
    } catch (err) {
      error('No se pudieron guardar las plantillas', err instanceof Error ? err.message : String(err))
      return false
    }
  }

  const use = (t: PromptTemplate) => {
    window.dispatchEvent(new CustomEvent('kairos:insert-text', { detail: t.text }))
    setOpen(false)
  }

  const addCurrent = async () => {
    const n = name.trim()
    if (!n || !current.trim()) return
    // La primera plantilla propia sustituye a las de ejemplo.
    const base = saved.filter((t) => t.name !== n)
    if (await save([...base, { name: n, text: current }])) {
      success('Plantilla guardada', n)
      setNaming(false)
      setName('')
    }
  }

  const remove = (t: PromptTemplate) => save((saved.length ? saved : STARTERS).filter((x) => x !== t))

  return (
    <div ref={ref} className="cb-anchor relative flex-shrink-0">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-surface-elevated hover:text-text transition-colors',
          open && 'bg-surface-elevated text-text'
        )}
        title="Plantillas de prompts"
        aria-label="Plantillas"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <BookText className="h-3.5 w-3.5" />
        <span className="cb-hide-md">Plantillas</span>
      </button>

      {open && (
        <div className="absolute bottom-full left-0 mb-2 w-72 rounded-xl border border-border bg-surface shadow-xl z-50 animate-in overflow-hidden" role="menu">
          <div className="px-3 pt-2.5 pb-1 text-[11px] font-medium uppercase tracking-wide text-text-muted">
            {saved.length ? 'Tus plantillas' : 'Plantillas de ejemplo'}
          </div>
          <div className="max-h-64 overflow-y-auto pb-1">
            {list.map((t) => (
              <div key={t.name} className="group flex items-center hover:bg-surface-elevated">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => use(t)}
                  className="flex-1 min-w-0 px-3 py-1.5 text-left"
                  title={t.text}
                >
                  <span className="block text-sm text-text truncate">{t.name}</span>
                  <span className="block text-[11px] text-text-muted truncate">{t.text.replace(/\s+/g, ' ')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => remove(t)}
                  className="p-1.5 mr-1 rounded text-text-muted opacity-0 group-hover:opacity-100 hover:text-danger transition-opacity"
                  aria-label={`Borrar la plantilla ${t.name}`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
          <div className="border-t border-border p-2">
            {naming ? (
              <form
                className="flex items-center gap-1.5"
                onSubmit={(e) => { e.preventDefault(); addCurrent() }}
              >
                <input
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Nombre de la plantilla"
                  maxLength={40}
                  className="flex-1 min-w-0 bg-bg border border-border-input rounded-md px-2 py-1 text-sm text-text outline-none focus:border-accent/60"
                />
                <button type="submit" disabled={!name.trim()} className="px-2 py-1 rounded-md bg-accent text-on-accent text-xs font-medium disabled:opacity-50">
                  Guardar
                </button>
              </form>
            ) : (
              <button
                type="button"
                disabled={!current.trim()}
                onClick={() => setNaming(true)}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-sm text-text-muted hover:text-text hover:bg-surface-elevated disabled:opacity-50 disabled:hover:bg-transparent"
                title={current.trim() ? undefined : 'Escribe algo en la barra para guardarlo'}
              >
                <Plus className="h-3.5 w-3.5" />
                Guardar el texto actual como plantilla
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
