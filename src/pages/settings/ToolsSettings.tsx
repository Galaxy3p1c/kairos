import { open } from '@tauri-apps/plugin-dialog'
import { Wrench, Search, FolderOpen, Terminal, FolderPlus, X, ShieldCheck, ShieldAlert, ShieldOff } from 'lucide-react'
import { cn } from '@/utils/helpers'
import { Button } from '@/components/ui'
import { useSettings } from '@/hooks'
import { useToast } from '@/components/ui/Toast'
import type { ToolPermissionMode } from '@/types'

export const Toggle = ({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) => (
  <button
    onClick={() => onChange(!checked)}
    className={cn('relative w-11 h-6 rounded-full transition-colors flex-shrink-0', checked ? 'bg-accent' : 'bg-border-input')}
    role="switch"
    aria-checked={checked}
    aria-label={label}
  >
    <span
      className={cn(
        'absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform',
        checked && 'translate-x-5'
      )}
    />
  </button>
)

const MODES: { value: ToolPermissionMode; title: string; description: string; icon: typeof ShieldCheck }[] = [
  {
    value: 'ask',
    title: 'Preguntar siempre',
    description: 'Pide permiso antes de usar cualquier herramienta.',
    icon: ShieldCheck,
  },
  {
    value: 'dangerous',
    title: 'Solo las peligrosas',
    description: 'Pregunta antes de escribir archivos, ejecutar comandos o usar herramientas MCP que modifican cosas. Buscar y leer no pregunta.',
    icon: ShieldAlert,
  },
  {
    value: 'never',
    title: 'No preguntar',
    description: 'Usa todas las herramientas sin pedir permiso. Úsalo solo si confías en lo que pides.',
    icon: ShieldOff,
  },
]

export function ToolsSettings() {
  const { settings, updateSettings } = useSettings()
  const { error } = useToast()
  const folders = settings.toolFolders ?? []

  const addFolder = async () => {
    try {
      const picked = await open({ directory: true, multiple: false, title: 'Elegir carpeta para las herramientas' })
      if (typeof picked === 'string' && !folders.includes(picked)) {
        updateSettings({ toolFolders: [...folders, picked] })
      }
    } catch (err) {
      error('No se pudo abrir el selector', err instanceof Error ? err.message : String(err))
    }
  }

  const tools = [
    { key: 'webTools' as const, icon: Search, title: 'Búsqueda web', description: 'Buscar en internet y leer páginas.' },
  ]

  return (
    <div className="space-y-8 max-w-2xl">
      <section>
        <h3 className="font-medium text-text mb-1 flex items-center gap-2">
          <ShieldCheck className="h-5 w-5" />
          Permisos
        </h3>
        <p className="text-sm text-text-muted mb-4">Cuándo pedir tu permiso antes de que la IA use una herramienta.</p>
        <div className="space-y-2" role="radiogroup">
          {MODES.map((mode) => {
            const active = (settings.toolPermission ?? 'ask') === mode.value
            return (
              <button
                key={mode.value}
                role="radio"
                aria-checked={active}
                onClick={() => updateSettings({ toolPermission: mode.value })}
                className={cn(
                  'w-full p-4 rounded-lg border text-left flex items-start gap-3 transition-colors',
                  active ? 'border-accent bg-accent/10' : 'border-border hover:border-border-input'
                )}
              >
                <mode.icon className={cn('h-5 w-5 mt-0.5 flex-shrink-0', active ? 'text-accent' : 'text-text-muted')} />
                <div>
                  <div className="font-medium text-text">{mode.title}</div>
                  <div className="text-sm text-text-muted">{mode.description}</div>
                </div>
                <span
                  className={cn(
                    'ml-auto mt-1 h-4 w-4 rounded-full border-2 flex-shrink-0',
                    active ? 'border-accent bg-accent shadow-[inset_0_0_0_3px_rgb(var(--color-surface))]' : 'border-border-input'
                  )}
                />
              </button>
            )
          })}
        </div>
      </section>

      <section>
        <h3 className="font-medium text-text mb-1 flex items-center gap-2">
          <Wrench className="h-5 w-5" />
          Herramientas integradas
        </h3>
        <p className="text-sm text-text-muted mb-4">Las herramientas MCP se configuran en la pestaña «Servidores MCP».</p>
        <div className="flex items-start gap-3 p-4 mb-2 bg-surface border border-border rounded-lg text-sm text-text-muted">
          <Terminal className="h-5 w-5 flex-shrink-0" />
          <p>
            <span className="font-medium text-text">Archivos y comandos</span> solo están en Kairos Code, siempre dentro de la carpeta
            del proyecto. El chat no trabaja con carpetas.
          </p>
        </div>
        <div className="space-y-2">
          {tools.map((t) => (
            <div key={t.key} className="flex items-center gap-3 p-4 bg-surface border border-border rounded-lg">
              <t.icon className="h-5 w-5 text-text-muted flex-shrink-0" />
              <div className="flex-1">
                <div className="font-medium text-text">{t.title}</div>
                <div className="text-sm text-text-muted">{t.description}</div>
              </div>
              <Toggle
                checked={settings[t.key] ?? true}
                onChange={(v) => updateSettings({ [t.key]: v })}
                label={t.title}
              />
            </div>
          ))}
        </div>
      </section>

      <section>
        <h3 className="font-medium text-text mb-1 flex items-center gap-2">
          <FolderOpen className="h-5 w-5" />
          Carpetas extra para Kairos Code
        </h3>
        <p className="text-sm text-text-muted mb-4">
          La carpeta del proyecto siempre está autorizada. Añade aquí otras a las que Kairos Code también pueda acceder (por ejemplo, una librería compartida).
        </p>
        <div className="space-y-2">
          {folders.length === 0 && (
            <div className="p-4 border border-dashed border-border rounded-lg text-sm text-text-muted text-center">
              Ninguna carpeta todavía
            </div>
          )}
          {folders.map((f) => (
            <div key={f} className="flex items-center gap-3 px-4 py-3 bg-surface border border-border rounded-lg">
              <FolderOpen className="h-4 w-4 text-accent flex-shrink-0" />
              <span className="font-mono text-sm text-text truncate flex-1" title={f}>{f}</span>
              <button
                onClick={() => updateSettings({ toolFolders: folders.filter((x) => x !== f) })}
                className="p-1 text-text-muted hover:text-danger"
                aria-label={`Quitar ${f}`}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
          <Button variant="secondary" onClick={addFolder}>
            <FolderPlus className="h-4 w-4 mr-2" />
            Añadir carpeta
          </Button>
        </div>
      </section>
    </div>
  )
}
