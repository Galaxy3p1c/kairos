import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Sparkles, FolderPlus, FolderOpen, Search, Trash2, FileText, Eye, Loader2 } from 'lucide-react'
import { cn } from '@/utils/helpers'
import { Button, Input, Modal, ConfirmDialog } from '@/components/ui'
import { useSettings, useSkills } from '@/hooks'
import { useAppStore } from '@/stores/appStore'
import { useToast } from '@/components/ui/Toast'
import { SkillsIllustration } from '@/components/brand/Illustrations'
import { MarkdownRenderer } from '@/components/chat/MarkdownRenderer'
import { Toggle } from './settings/ToolsSettings'
import { pickProjectFolder, folderName } from '@/utils/newConversation'
import { installSkill, deleteSkill, readSkill, skillsFolder, showItemInFolder } from '@/utils/tauri'
import type { Skill } from '@/types'

const SOURCES: Record<Skill['source'], { label: string; hint: string }> = {
  project: { label: 'Del proyecto', hint: '.claude/skills del proyecto abierto' },
  kairos: { label: 'Instaladas', hint: 'en la carpeta de skills de Kairos' },
  claude: { label: 'Claude', hint: '~/.claude/skills (compartidas con Claude Code)' },
}

/** Quita el frontmatter para mostrar solo las instrucciones. */
const stripFrontmatter = (text: string) => text.replace(/^﻿?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')

export function SkillsPage() {
  const { conversations, activeConversationId } = useAppStore()
  const workspace = conversations.find((c) => c.id === activeConversationId)?.workspace ?? null
  const { skills, isLoading } = useSkills(workspace)
  const { settings, updateSettings } = useSettings()
  const { success, error } = useToast()
  const queryClient = useQueryClient()
  const [query, setQuery] = useState('')
  const [viewing, setViewing] = useState<{ skill: Skill; content: string } | null>(null)
  const [deleting, setDeleting] = useState<Skill | null>(null)
  const [busy, setBusy] = useState(false)

  const msg = (err: unknown) => (err instanceof Error ? err.message : String(err))
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['skills'] })

  const q = query.toLowerCase()
  const visible = skills.filter((s) => !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q))
  const groups = (['project', 'kairos', 'claude'] as const)
    .map((source) => ({ source, items: visible.filter((s) => s.source === source) }))
    .filter((g) => g.items.length > 0)
  const enabledCount = skills.filter((s) => s.enabled).length

  const toggle = (skill: Skill, enabled: boolean) => {
    const disabled = new Set(settings.disabledSkills ?? [])
    if (enabled) disabled.delete(skill.name)
    else disabled.add(skill.name)
    updateSettings({ disabledSkills: [...disabled] })
    // Reflejo inmediato en la lista.
    queryClient.setQueriesData<Skill[]>({ queryKey: ['skills'] }, (old) =>
      old?.map((s) => (s.name === skill.name ? { ...s, enabled } : s))
    )
  }

  const install = async () => {
    const folder = await pickProjectFolder()
    if (!folder) return
    setBusy(true)
    try {
      const skill = await installSkill(folder)
      success('Skill instalada', skill.name)
      refresh()
    } catch (err) {
      error('No se pudo instalar', msg(err))
    } finally {
      setBusy(false)
    }
  }

  const openFolder = async () => {
    try {
      await showItemInFolder(await skillsFolder())
    } catch (err) {
      error('No se pudo abrir la carpeta', msg(err))
    }
  }

  const view = async (skill: Skill) => {
    try {
      setViewing({ skill, content: stripFrontmatter(await readSkill(skill.path)) })
    } catch (err) {
      error('No se pudo leer la skill', msg(err))
    }
  }

  const remove = async () => {
    if (!deleting) return
    try {
      await deleteSkill(deleting.path)
      success('Skill eliminada', deleting.name)
      refresh()
    } catch (err) {
      error('No se pudo eliminar', msg(err))
    } finally {
      setDeleting(null)
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl mx-auto px-8 py-10 space-y-8 animate-in">
        <header className="flex items-center gap-8">
          <div className="flex-1">
            <h1 className="text-2xl font-semibold text-text">Skills</h1>
            <p className="text-text-muted mt-2 max-w-xl">
              Paquetes de instrucciones que enseñan a Kairos tareas concretas. La IA usa la adecuada cuando encaja con
              lo que pides, o puedes llamarla escribiendo <code className="px-1.5 py-0.5 rounded bg-surface-elevated text-accent text-sm">/nombre</code> al
              principio del mensaje.
            </p>
            <div className="flex gap-2 mt-5">
              <Button onClick={install} disabled={busy}>
                {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <FolderPlus className="h-4 w-4 mr-2" />}
                Instalar desde carpeta
              </Button>
              <Button variant="secondary" onClick={openFolder}>
                <FolderOpen className="h-4 w-4 mr-2" />
                Abrir carpeta de skills
              </Button>
            </div>
          </div>
          <SkillsIllustration className="w-56 h-auto flex-shrink-0 hidden md:block" />
        </header>

        <div className="flex items-center gap-4">
          <div className="flex-1 max-w-sm">
            <Input
              placeholder="Buscar skills…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              leftIcon={<Search className="h-4 w-4" />}
            />
          </div>
          <span className="text-sm text-text-muted">
            {skills.length} instaladas · {enabledCount} activas
            {workspace && <> · proyecto <span className="text-text">{folderName(workspace)}</span></>}
          </span>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-text-muted" /></div>
        ) : skills.length === 0 ? (
          <div className="text-center py-16 text-text-muted border border-dashed border-border rounded-xl">
            <Sparkles className="h-10 w-10 mx-auto mb-3 opacity-50" />
            <p className="text-lg text-text">No hay skills instaladas</p>
            <p className="text-sm mt-1 max-w-md mx-auto">
              Pulsa «Instalar desde carpeta» y elige una carpeta que contenga un archivo SKILL.md.
            </p>
          </div>
        ) : groups.length === 0 ? (
          <p className="text-center py-12 text-text-muted">Ninguna skill coincide con «{query}»</p>
        ) : (
          groups.map((g) => (
            <section key={g.source}>
              <h2 className="text-xs font-medium uppercase tracking-wider text-text-muted mb-3" title={SOURCES[g.source].hint}>
                {SOURCES[g.source].label} <span className="normal-case tracking-normal">· {SOURCES[g.source].hint}</span>
              </h2>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {g.items.map((skill) => (
                  <div
                    key={skill.path}
                    className={cn(
                      'p-4 rounded-xl border bg-surface flex flex-col transition-opacity',
                      skill.enabled ? 'border-border' : 'border-border opacity-60'
                    )}
                  >
                    <div className="flex items-start gap-3">
                      <div className="h-9 w-9 rounded-lg bg-accent/15 text-accent flex items-center justify-center flex-shrink-0">
                        <Sparkles className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-text font-mono text-sm truncate">/{skill.name}</div>
                        <div className="text-xs text-text-muted flex items-center gap-1 mt-0.5">
                          <FileText className="h-3 w-3" />
                          {skill.files.length === 0 ? 'Solo SKILL.md' : `SKILL.md + ${skill.files.length} archivos`}
                        </div>
                      </div>
                      <Toggle checked={skill.enabled} onChange={(v) => toggle(skill, v)} label={`Activar ${skill.name}`} />
                    </div>
                    <p className="text-sm text-text-muted mt-3 line-clamp-3 flex-1">
                      {skill.description || 'Sin descripción'}
                    </p>
                    <div className="flex items-center gap-1 mt-3 -ml-2">
                      <Button variant="ghost" size="sm" onClick={() => view(skill)}>
                        <Eye className="h-4 w-4 mr-1.5" />
                        Ver
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => showItemInFolder(skill.path).catch(() => {})}>
                        <FolderOpen className="h-4 w-4 mr-1.5" />
                        Mostrar
                      </Button>
                      {skill.source === 'kairos' && (
                        <Button variant="ghost" size="sm" className="text-danger ml-auto" onClick={() => setDeleting(skill)}>
                          <Trash2 className="h-4 w-4 mr-1.5" />
                          Eliminar
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))
        )}
      </div>

      <Modal isOpen={!!viewing} onClose={() => setViewing(null)} title={viewing ? `/${viewing.skill.name}` : ''} size="xl">
        {viewing && (
          <div className="space-y-3">
            <p className="text-sm text-text-muted">{viewing.skill.description}</p>
            <div className="max-h-[60vh] overflow-y-auto rounded-lg border border-border bg-bg p-4 prose prose-sm max-w-none">
              <MarkdownRenderer content={viewing.content} />
            </div>
            <p className="text-xs text-text-muted font-mono truncate" title={viewing.skill.path}>{viewing.skill.path}</p>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        isOpen={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={remove}
        title="Eliminar skill"
        message={deleting ? `Se borrará la carpeta de «${deleting.name}» de Kairos. No se puede deshacer.` : ''}
        confirmText="Eliminar"
        variant="danger"
      />
    </div>
  )
}
