import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { FileText, FolderInput, Image as ImageIcon, Loader2, Trash2, Upload, X } from 'lucide-react'
import { Button, Input, Modal, Textarea } from '../ui'
import { useToast } from '../ui/Toast'
import { useAppStore } from '../../stores/appStore'
import { cn, fileToBase64, formatBytes, getMimeType } from '../../utils/helpers'
import {
  addProjectFile, createProject, deleteProject, deleteProjectFile, listProjectFiles, readFolderMemory, updateProject,
} from '../../utils/tauri'
import type { Project } from '../../types'
import { useProjects } from '../../hooks/useProjects'

const MAX_BYTES = 10 * 1024 * 1024
const ACCEPT = '.txt,.md,.csv,.json,.yaml,.yml,.toml,.xml,.html,.css,.js,.ts,.jsx,.tsx,.py,.rs,.go,.java,.c,.cpp,.h,.sh,.pdf,.png,.jpg,.jpeg,.webp,.gif'

/**
 * Crear o editar un proyecto del chat: nombre, descripción, instrucciones
 * y archivos de conocimiento. Se abre con `setEditingProject('new' | id)`.
 */
export function ProjectDialog() {
  const { projects } = useProjects()
  const editing = useAppStore((s) => s.editingProject)
  const close = () => useAppStore.getState().setEditingProject(null)
  const project = editing && editing !== 'new' ? projects.find((p) => p.id === editing) : undefined
  return (
    <Modal
      isOpen={!!editing}
      onClose={close}
      title={project ? 'Editar proyecto' : 'Nuevo proyecto'}
      description="Sus instrucciones y archivos se añaden a todas las conversaciones del proyecto."
      size="lg"
    >
      {editing && <ProjectForm key={editing} project={project} onDone={close} />}
    </Modal>
  )
}

function ProjectForm({ project, onDone }: { project?: Project; onDone: () => void }) {
  const qc = useQueryClient()
  const { success, error } = useToast()
  const [name, setName] = useState(project?.name ?? '')
  const [description, setDescription] = useState(project?.description ?? '')
  const [instructions, setInstructions] = useState(project?.instructions ?? '')
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const [projectId, setProjectId] = useState(project?.id)

  const { data: files = [] } = useQuery({
    queryKey: ['project-files', projectId],
    queryFn: () => listProjectFiles(projectId!),
    enabled: !!projectId,
  })
  useEffect(() => setConfirmDelete(false), [projectId])

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['projects'] })
    qc.invalidateQueries({ queryKey: ['project-files', projectId] })
  }

  /** Los archivos necesitan un proyecto guardado: si es nuevo, se crea al subir el primero. */
  const ensureProject = async (): Promise<string | null> => {
    if (projectId) return projectId
    if (!name.trim()) {
      error('Ponle un nombre', 'El proyecto necesita un nombre antes de añadir archivos')
      return null
    }
    const id = await createProject({ name, description, instructions })
    setProjectId(id)
    qc.invalidateQueries({ queryKey: ['projects'] })
    return id
  }

  const save = async () => {
    if (!name.trim()) return error('Ponle un nombre al proyecto')
    setSaving(true)
    try {
      if (projectId) await updateProject(projectId, { name, description, instructions })
      else await createProject({ name, description, instructions })
      refresh()
      success(project ? 'Proyecto guardado' : 'Proyecto creado', name.trim())
      onDone()
    } catch (e) {
      error('No se pudo guardar', String(e))
    } finally {
      setSaving(false)
    }
  }

  const upload = async (list: FileList | null) => {
    if (!list?.length) return
    const id = await ensureProject()
    if (!id) return
    setUploading(true)
    for (const file of Array.from(list)) {
      if (file.size > MAX_BYTES) {
        error('Archivo demasiado grande', `${file.name} supera los 10 MB`)
        continue
      }
      try {
        const mime = file.type && file.type !== 'application/octet-stream' ? file.type : getMimeType(file.name)
        await addProjectFile(id, file.name, mime, await fileToBase64(file))
      } catch (e) {
        error('No se pudo añadir', String(e))
      }
    }
    setUploading(false)
    if (fileRef.current) fileRef.current.value = ''
    qc.invalidateQueries({ queryKey: ['projects'] })
    qc.invalidateQueries({ queryKey: ['project-files', id] })
  }

  // Encaje con Kairos Code: las instrucciones pueden venir del KAIROS.md de una carpeta.
  const importMemory = async () => {
    const folder = await openDialog({ directory: true, multiple: false, title: 'Carpeta con KAIROS.md' })
    if (typeof folder !== 'string') return
    const text = await readFolderMemory(folder).catch(() => null)
    if (!text) return error('Sin instrucciones', 'Esa carpeta no tiene KAIROS.md (ni CLAUDE.md o AGENTS.md)')
    setInstructions((cur) => (cur.trim() ? `${cur.trim()}\n\n${text}` : text))
    success('Instrucciones importadas', 'Revísalas y guarda el proyecto')
  }

  const remove = async () => {
    if (!projectId) return onDone()
    if (!confirmDelete) return setConfirmDelete(true)
    await deleteProject(projectId)
    qc.invalidateQueries({ queryKey: ['projects'] })
    qc.invalidateQueries({ queryKey: ['conversations'] })
    success('Proyecto eliminado', 'Sus conversaciones siguen en Recientes')
    onDone()
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-text">Nombre</span>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Viaje a Japón" maxLength={80} autoFocus />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-text">Descripción <span className="font-normal text-text-muted">(opcional)</span></span>
          <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="De qué va el proyecto" maxLength={160} />
        </label>
      </div>

      <label className="block text-sm">
        <span className="mb-1 flex items-center justify-between">
          <span className="font-medium text-text">Instrucciones</span>
          <button type="button" onClick={importMemory} className="flex items-center gap-1 text-xs text-text-muted hover:text-accent transition-colors">
            <FolderInput className="h-3.5 w-3.5" /> Importar KAIROS.md
          </button>
        </span>
        <Textarea
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          rows={6}
          placeholder="Cómo debe responder Kairos en este proyecto: tono, contexto, qué evitar…"
        />
        <span className="mt-1 block text-xs text-text-muted">
          En Kairos Code, el equivalente es el archivo KAIROS.md de la carpeta del proyecto.
        </span>
      </label>

      <div>
        <div className="mb-1 flex items-center justify-between text-sm">
          <span className="font-medium text-text">Conocimiento</span>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            className="flex items-center gap-1 text-xs text-text-muted hover:text-accent transition-colors disabled:opacity-50"
          >
            {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />} Añadir archivos
          </button>
          <input ref={fileRef} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => upload(e.target.files)} />
        </div>
        {files.length === 0 ? (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="w-full rounded-lg border border-dashed border-border px-3 py-5 text-center text-xs text-text-muted hover:border-accent/50 hover:text-text transition-colors"
          >
            Documentos, código, PDF o imágenes que Kairos debe tener en cuenta (máx. 10 MB cada uno)
          </button>
        ) : (
          <ul className="max-h-48 space-y-1 overflow-y-auto" role="list">
            {files.map((f, i) => (
              <li
                key={f.id}
                className="task-row-in group flex items-center gap-2 rounded-lg border border-border bg-surface px-2 py-1.5 text-sm"
                style={{ animationDelay: `${i * 30}ms` }}
              >
                <span className={cn('flex h-6 w-6 items-center justify-center rounded', f.mimeType === 'application/pdf' ? 'bg-danger/15 text-danger' : 'bg-border-input text-text-muted')}>
                  {f.mimeType.startsWith('image/') ? <ImageIcon className="h-3.5 w-3.5" /> : <FileText className="h-3.5 w-3.5" />}
                </span>
                <span className="min-w-0 flex-1 truncate text-text">{f.name}</span>
                <span className="text-xs text-text-muted">{formatBytes(f.size)}</span>
                <button
                  type="button"
                  onClick={async () => { await deleteProjectFile(f.id); refresh() }}
                  className="rounded p-0.5 text-text-muted opacity-0 hover:text-danger group-hover:opacity-100 focus:opacity-100"
                  aria-label={`Quitar ${f.name}`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex items-center gap-2 pt-2">
        {projectId && (
          <Button variant="ghost" size="sm" onClick={remove} className={cn('text-danger hover:bg-danger/10', confirmDelete && 'bg-danger/10')}>
            <Trash2 className="mr-1.5 h-4 w-4" /> {confirmDelete ? '¿Seguro? Pulsa otra vez' : 'Eliminar proyecto'}
          </Button>
        )}
        <span className="flex-1" />
        <Button variant="ghost" size="sm" onClick={onDone}>Cancelar</Button>
        <Button size="sm" onClick={save} disabled={saving || !name.trim()}>
          {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
          {project || projectId ? 'Guardar' : 'Crear proyecto'}
        </Button>
      </div>
    </div>
  )
}
