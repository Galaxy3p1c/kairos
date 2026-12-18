import { FolderOpen, FolderPlus, Play, Check, ChevronRight, Code2 } from 'lucide-react'
import { useAppStore } from '../../stores/appStore'
import { cn, formatRelativeTime } from '../../utils/helpers'
import { codeProjects, chooseCodeProject, folderName, openCodeHome, changeProject } from '../../utils/newConversation'
import { RavenMascot } from '../brand/RavenMascot'
import { Button } from '../ui'

/**
 * Bienvenida de Kairos Code: arriba, en qué estabas trabajando (para seguir);
 * debajo, en qué proyecto se trabaja ahora. Si no se cambia, se queda el último.
 */
export function CodeWelcome() {
  const conversations = useAppStore((s) => s.conversations)
  const activeId = useAppStore((s) => s.activeConversationId)
  const codeProject = useAppStore((s) => s.codeProject)
  const setCodeProject = useAppStore((s) => s.setCodeProject)
  const setActive = useAppStore((s) => s.setActiveConversation)

  const projects = codeProjects(conversations.filter((c) => !c.archivedAt))
  const active = conversations.find((c) => c.id === activeId)
  // Una sesión nueva ya creada (sin mensajes): su proyecto ya está fijado.
  const project = active ? active.workspace ?? null : codeProject
  const last = active
    ? undefined
    : projects.find((p) => p.path === codeProject)?.sessions[0] ?? projects[0]?.sessions[0]
  const shown = projects.slice(0, 6)
  if (codeProject && !shown.some((p) => p.path === codeProject)) shown.unshift({ path: codeProject, updatedAt: 0, sessions: [] })

  return (
    <div className="flex-1 flex items-center justify-center p-8 overflow-y-auto">
      <div className="w-full max-w-lg animate-in">
        {last && (
          <button
            onClick={() => setActive(last.id)}
            className="group w-full mb-8 flex items-center gap-3 rounded-xl border border-border bg-surface-elevated/60 px-4 py-3 text-left hover:border-accent/50 hover:bg-surface-elevated transition-colors"
          >
            <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
              <Play className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs text-text-muted">Estabas trabajando en</span>
              <span className="block truncate text-sm font-medium text-text">{last.title || 'Sesión sin título'}</span>
              <span className="block truncate text-xs text-text-muted">
                {folderName(last.workspace)} · {formatRelativeTime(last.updatedAt)}
              </span>
            </span>
            <span className="flex items-center gap-1 text-xs text-accent opacity-80 group-hover:opacity-100">
              Seguir <ChevronRight className="h-3.5 w-3.5" />
            </span>
          </button>
        )}

        <div className="text-center">
          <RavenMascot live className="w-28 mx-auto mb-4" />
          <h2 className="text-2xl font-semibold text-text mb-2 tracking-tight">
            {active ? 'Kairos Code' : '¿En qué proyecto trabajamos?'}
          </h2>
          <p className="text-text-muted mb-6">
            {project
              ? `Escribe abajo lo que quieras hacer en «${folderName(project)}»: Kairos explora el código, edita archivos y ejecuta comandos con tu permiso.`
              : 'Elige la carpeta del proyecto: Kairos lo explora, edita archivos y ejecuta comandos con tu permiso.'}
          </p>
        </div>

        {active ? (
          <div className="flex justify-center">
            <Button variant="secondary" size="sm" onClick={() => changeProject(active.id)}>
              <FolderOpen className="h-4 w-4 mr-1.5" />
              {project ? 'Cambiar de proyecto' : 'Elegir proyecto'}
            </Button>
          </div>
        ) : shown.length === 0 ? (
          <div className="flex justify-center">
            <Button variant="primary" size="lg" onClick={() => chooseCodeProject()}>
              <FolderOpen className="h-5 w-5 mr-2" />
              Abrir proyecto
            </Button>
          </div>
        ) : (
          <div className="space-y-1.5" role="radiogroup" aria-label="Proyecto">
            {shown.map((p) => {
              const selected = p.path === codeProject
              return (
                <button
                  key={p.path}
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setCodeProject(p.path)}
                  title={p.path}
                  className={cn(
                    'w-full flex items-center gap-3 rounded-lg border px-3 py-2 text-left transition-colors',
                    selected ? 'border-accent bg-accent/10' : 'border-border hover:border-border-input hover:bg-surface-elevated'
                  )}
                >
                  <FolderOpen className={cn('h-4 w-4 flex-shrink-0', selected ? 'text-accent' : 'text-text-muted')} />
                  <span className="min-w-0 flex-1">
                    <span className={cn('block truncate text-sm', selected ? 'font-medium text-text' : 'text-text')}>{folderName(p.path)}</span>
                    <span className="block truncate text-xs text-text-muted">
                      {p.sessions.length
                        ? `${p.sessions.length} ${p.sessions.length === 1 ? 'sesión' : 'sesiones'} · ${formatRelativeTime(p.updatedAt)}`
                        : 'Sin sesiones todavía'}
                    </span>
                  </span>
                  {selected && <Check className="h-4 w-4 flex-shrink-0 text-accent" />}
                </button>
              )
            })}
            <button
              onClick={() => chooseCodeProject()}
              className="w-full flex items-center gap-3 rounded-lg border border-dashed border-border px-3 py-2 text-left text-sm text-text-muted hover:border-border-input hover:text-text transition-colors"
            >
              <FolderPlus className="h-4 w-4 flex-shrink-0" />
              Abrir otra carpeta…
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/** Barra superior de Kairos Code: en qué proyecto y en qué sesión se está trabajando. */
export function CodeProjectBar() {
  const conversations = useAppStore((s) => s.conversations)
  const activeId = useAppStore((s) => s.activeConversationId)
  const codeProject = useAppStore((s) => s.codeProject)
  const active = conversations.find((c) => c.id === activeId)
  const project = active ? active.workspace ?? null : codeProject
  return (
    <div className="flex items-center gap-1.5 border-b border-border px-4 py-2 text-sm min-h-[41px]">
      <Code2 className="h-4 w-4 flex-shrink-0 text-accent" />
      <button
        onClick={() => (active ? openCodeHome() : chooseCodeProject())}
        className="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 font-medium text-text hover:bg-surface-elevated transition-colors"
        title={project ? `${project}\n${active ? 'Ver los proyectos' : 'Cambiar de proyecto'}` : 'Elegir proyecto'}
      >
        <FolderOpen className="h-3.5 w-3.5 flex-shrink-0 text-text-muted" />
        <span className="truncate">{project ? folderName(project) : 'Sin proyecto'}</span>
      </button>
      <ChevronRight className="h-3.5 w-3.5 flex-shrink-0 text-text-muted" />
      <span className="truncate text-text-muted">{active ? active.title || 'Sesión nueva' : 'Sesión nueva'}</span>
    </div>
  )
}
