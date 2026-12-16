import { useState } from 'react'
import {
  Brain, FolderTree, Globe, GitBranch, Github, MonitorSmartphone, BookOpen, Search, Clock, Lightbulb,
  NotebookPen, Plus, Check, Loader2, FolderOpen,
} from 'lucide-react'
import { cn } from '@/utils/helpers'
import { Button, Input, Modal } from '@/components/ui'
import { useMCPServers } from '@/hooks'
import { useToast } from '@/components/ui/Toast'
import { ConnectorsIllustration } from '@/components/brand/Illustrations'
import { McpSettings } from './settings/McpSettings'
import { pickProjectFolder } from '@/utils/newConversation'
import type { MCPServerInput } from '@/types'

interface Field {
  key: string
  label: string
  kind: 'env' | 'folder' | 'header-bearer'
  placeholder?: string
  secret?: boolean
  help?: string
}

interface CatalogEntry {
  id: string
  name: string
  description: string
  icon: typeof Brain
  color: string
  category: 'Productividad' | 'Desarrollo' | 'Web' | 'Utilidades'
  /** Requisito para que funcione (se muestra en la ficha). */
  needs?: string
  fields?: Field[]
  build: (values: Record<string, string>) => MCPServerInput
}

const stdio = (name: string, command: string, args: string[], env: Record<string, string> = {}): MCPServerInput => ({
  name, transport: 'stdio', command, args, env, url: null, headers: {}, enabled: true,
})
const http = (name: string, url: string, headers: Record<string, string> = {}): MCPServerInput => ({
  name, transport: 'http', command: null, args: [], env: {}, url, headers, enabled: true,
})

const CATALOG: CatalogEntry[] = [
  {
    id: 'memory', name: 'Memoria', icon: Brain, color: 'from-violet-500 to-fuchsia-500', category: 'Productividad',
    description: 'Un grafo de conocimiento donde la IA recuerda datos entre conversaciones.',
    needs: 'Node.js',
    build: () => stdio('memoria', 'npx', ['-y', '@modelcontextprotocol/server-memory']),
  },
  {
    id: 'filesystem', name: 'Sistema de archivos', icon: FolderTree, color: 'from-amber-500 to-orange-500', category: 'Productividad',
    description: 'Operaciones avanzadas con archivos (mover, buscar, editar) dentro de una carpeta.',
    needs: 'Node.js',
    fields: [{ key: 'folder', label: 'Carpeta', kind: 'folder' }],
    build: (v) => stdio('archivos', 'npx', ['-y', '@modelcontextprotocol/server-filesystem', v.folder]),
  },
  {
    id: 'thinking', name: 'Pensamiento secuencial', icon: Lightbulb, color: 'from-yellow-400 to-amber-500', category: 'Utilidades',
    description: 'Ayuda a la IA a resolver problemas complejos paso a paso.',
    needs: 'Node.js',
    build: () => stdio('pensamiento', 'npx', ['-y', '@modelcontextprotocol/server-sequential-thinking']),
  },
  {
    id: 'github', name: 'GitHub', icon: Github, color: 'from-slate-500 to-slate-700', category: 'Desarrollo',
    description: 'Repositorios, issues, pull requests y Actions con el servidor oficial de GitHub.',
    fields: [{
      key: 'token', label: 'Token de acceso personal', kind: 'header-bearer', secret: true, placeholder: 'github_pat_…',
      help: 'Créalo en GitHub → Settings → Developer settings → Personal access tokens.',
    }],
    build: (v) => http('github', 'https://api.githubcopilot.com/mcp/', { Authorization: `Bearer ${v.token}` }),
  },
  {
    id: 'git', name: 'Git', icon: GitBranch, color: 'from-orange-500 to-red-500', category: 'Desarrollo',
    description: 'Historial, diferencias, ramas y commits de un repositorio local.',
    needs: 'uv (Python)',
    fields: [{ key: 'folder', label: 'Repositorio', kind: 'folder' }],
    build: (v) => stdio('git', 'uvx', ['mcp-server-git', '--repository', v.folder]),
  },
  {
    id: 'context7', name: 'Context7', icon: BookOpen, color: 'from-emerald-500 to-teal-500', category: 'Desarrollo',
    description: 'Documentación actualizada de miles de librerías y frameworks.',
    build: () => http('context7', 'https://mcp.context7.com/mcp'),
  },
  {
    id: 'playwright', name: 'Navegador', icon: MonitorSmartphone, color: 'from-green-500 to-emerald-600', category: 'Web',
    description: 'La IA abre páginas, hace clic y rellena formularios en un navegador real (Playwright).',
    needs: 'Node.js',
    build: () => stdio('navegador', 'npx', ['-y', '@playwright/mcp@latest']),
  },
  {
    id: 'fetch', name: 'Lector web', icon: Globe, color: 'from-sky-500 to-blue-600', category: 'Web',
    description: 'Descarga páginas y las convierte a Markdown limpio.',
    needs: 'uv (Python)',
    build: () => stdio('lector-web', 'uvx', ['mcp-server-fetch']),
  },
  {
    id: 'brave', name: 'Brave Search', icon: Search, color: 'from-orange-400 to-rose-500', category: 'Web',
    description: 'Búsqueda web con la API de Brave (más fiable que la búsqueda integrada).',
    needs: 'Node.js',
    fields: [{ key: 'BRAVE_API_KEY', label: 'API key de Brave', kind: 'env', secret: true, placeholder: 'BSA…' }],
    build: (v) => stdio('brave', 'npx', ['-y', '@brave/brave-search-mcp-server'], { BRAVE_API_KEY: v.BRAVE_API_KEY }),
  },
  {
    id: 'notion', name: 'Notion', icon: NotebookPen, color: 'from-neutral-500 to-neutral-700', category: 'Productividad',
    description: 'Busca, lee y edita páginas y bases de datos de Notion.',
    needs: 'Node.js',
    fields: [{
      key: 'NOTION_TOKEN', label: 'Token de integración', kind: 'env', secret: true, placeholder: 'ntn_…',
      help: 'Crea una integración interna en notion.so/my-integrations y compártele las páginas.',
    }],
    build: (v) => stdio('notion', 'npx', ['-y', '@notionhq/notion-mcp-server'], { NOTION_TOKEN: v.NOTION_TOKEN }),
  },
  {
    id: 'time', name: 'Hora y zonas horarias', icon: Clock, color: 'from-cyan-500 to-sky-600', category: 'Utilidades',
    description: 'Hora actual y conversiones entre zonas horarias.',
    needs: 'uv (Python)',
    build: () => stdio('hora', 'uvx', ['mcp-server-time']),
  },
]

export function ConnectorsPage() {
  const { servers, addServer } = useMCPServers()
  const { success, error } = useToast()
  const [installing, setInstalling] = useState<CatalogEntry | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [filter, setFilter] = useState<'Todos' | CatalogEntry['category']>('Todos')

  const installedNames = new Set(servers.map((s) => s.name))
  const isInstalled = (e: CatalogEntry) => installedNames.has(e.build(Object.fromEntries((e.fields ?? []).map((f) => [f.key, '']))).name)

  const install = async (entry: CatalogEntry, vals: Record<string, string>) => {
    const missing = (entry.fields ?? []).find((f) => !vals[f.key]?.trim())
    if (missing) {
      error('Falta un dato', missing.label)
      return
    }
    setBusy(entry.id)
    try {
      const saved = await addServer(entry.build(vals))
      setInstalling(null)
      if (saved.status === 'error') {
        error(`${entry.name} no arrancó`, saved.error?.split('\n')[0] ?? (entry.needs ? `Necesita ${entry.needs}` : ''))
      } else {
        success(`${entry.name} conectado`, `${saved.tools.length} herramientas disponibles`)
      }
    } catch (err) {
      error('No se pudo conectar', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const start = (entry: CatalogEntry) => {
    if (entry.fields?.length) {
      setValues({})
      setInstalling(entry)
    } else {
      install(entry, {})
    }
  }

  const categories = ['Todos', 'Productividad', 'Desarrollo', 'Web', 'Utilidades'] as const
  const visible = CATALOG.filter((e) => filter === 'Todos' || e.category === filter)

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl mx-auto px-8 py-10 space-y-10 animate-in">
        <header className="flex items-center gap-8">
          <div className="flex-1">
            <h1 className="text-2xl font-semibold text-text">Conectores</h1>
            <p className="text-text-muted mt-2 max-w-xl">
              Conecta Kairos con tus herramientas y servicios mediante servidores MCP. La IA podrá usarlos
              en el chat y en Kairos Code, con los permisos que elijas en Configuración → Herramientas.
            </p>
          </div>
          <ConnectorsIllustration className="w-56 h-auto flex-shrink-0 hidden md:block" />
        </header>

        <section>
          <div className="flex items-center justify-between mb-4 gap-4">
            <h2 className="font-medium text-text">Explorar</h2>
            <div className="flex gap-1 p-1 bg-surface border border-border rounded-lg" role="tablist">
              {categories.map((c) => (
                <button
                  key={c}
                  role="tab"
                  aria-selected={filter === c}
                  onClick={() => setFilter(c)}
                  className={cn(
                    'px-3 py-1 rounded-md text-sm transition-colors',
                    filter === c ? 'bg-surface-elevated text-text shadow-sm' : 'text-text-muted hover:text-text'
                  )}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {visible.map((entry) => {
              const installed = isInstalled(entry)
              return (
                <div
                  key={entry.id}
                  className="group p-4 rounded-xl border border-border bg-surface hover:border-border-input transition-colors flex flex-col"
                >
                  <div className="flex items-start gap-3">
                    <div className={cn('h-10 w-10 rounded-lg bg-gradient-to-br flex items-center justify-center flex-shrink-0 shadow-sm', entry.color)}>
                      <entry.icon className="h-5 w-5 text-white" />
                    </div>
                    <div className="min-w-0">
                      <div className="font-medium text-text">{entry.name}</div>
                      <div className="text-xs text-text-muted">{entry.category}{entry.needs && ` · necesita ${entry.needs}`}</div>
                    </div>
                  </div>
                  <p className="text-sm text-text-muted mt-3 flex-1">{entry.description}</p>
                  <div className="mt-4">
                    {installed ? (
                      <span className="inline-flex items-center gap-1.5 text-sm text-success">
                        <Check className="h-4 w-4" /> Añadido
                      </span>
                    ) : (
                      <Button size="sm" variant="secondary" onClick={() => start(entry)} disabled={busy === entry.id}>
                        {busy === entry.id
                          ? <><Loader2 className="h-4 w-4 mr-1.5 animate-spin" />Conectando…</>
                          : <><Plus className="h-4 w-4 mr-1.5" />Conectar</>}
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        <section>
          <McpSettings />
        </section>
      </div>

      <Modal isOpen={!!installing} onClose={() => setInstalling(null)} title={installing ? `Conectar ${installing.name}` : ''}>
        {installing && (
          <div className="space-y-4">
            <p className="text-sm text-text-muted">{installing.description}</p>
            {installing.fields?.map((f) =>
              f.kind === 'folder' ? (
                <div key={f.key}>
                  <label className="block text-sm font-medium text-text mb-2">{f.label}</label>
                  <button
                    onClick={async () => {
                      const folder = await pickProjectFolder()
                      if (folder) setValues((v) => ({ ...v, [f.key]: folder }))
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2.5 rounded-lg border border-border-input bg-surface text-left text-sm hover:border-accent transition-colors"
                  >
                    <FolderOpen className="h-4 w-4 text-accent flex-shrink-0" />
                    <span className={cn('truncate font-mono', values[f.key] ? 'text-text' : 'text-text-muted')}>
                      {values[f.key] || 'Elegir carpeta…'}
                    </span>
                  </button>
                </div>
              ) : (
                <Input
                  key={f.key}
                  label={f.label}
                  type={f.secret ? 'password' : 'text'}
                  value={values[f.key] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                  placeholder={f.placeholder}
                  helperText={f.help}
                  autoComplete="off"
                />
              )
            )}
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setInstalling(null)}>Cancelar</Button>
              <Button onClick={() => install(installing, values)} disabled={busy === installing.id}>
                {busy === installing.id && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                Conectar
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
