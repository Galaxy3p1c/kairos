import { open } from '@tauri-apps/plugin-dialog'
import { createConversation, setConversationWorkspace } from './tauri'
import { useAppStore } from '../stores/appStore'
import { useToastStore } from '../components/ui/Toast'
import { queryClient } from '../queryClient'
import type { Conversation, ConversationMode } from '../types'

const errorText = (err: unknown) =>
  typeof err === 'string' ? err : err instanceof Error ? err.message : undefined

/** Abre el selector de carpetas y devuelve la ruta elegida (o null si se cancela). */
export async function pickProjectFolder(): Promise<string | null> {
  try {
    const picked = await open({ directory: true, multiple: false, title: 'Elegir carpeta del proyecto' })
    return typeof picked === 'string' ? picked : null
  } catch (err) {
    useToastStore.getState().add({ type: 'error', title: 'No se pudo abrir el selector', message: errorText(err) })
    return null
  }
}

/** Nombre corto de una carpeta (último segmento de la ruta). */
export const folderName = (path?: string | null) => (path ? path.split(/[\\/]/).filter(Boolean).pop() ?? path : '')

/**
 * Crea una conversación con el proveedor y modelo seleccionados
 * (o los del primer proveedor activo). Sin proveedores, abre el onboarding.
 * En modo «code» pide la carpeta del proyecto si no se indica.
 */
export async function startNewConversation(
  opts: { mode?: ConversationMode; workspace?: string | null; projectId?: string | null } = {}
): Promise<Conversation | null> {
  const state = useAppStore.getState()
  const mode: ConversationMode = opts.mode ?? (state.currentView === 'code' ? 'code' : 'chat')
  const enabled = state.providers.filter((p) => p.enabled)
  const provider = enabled.find((p) => p.id === state.selectedProviderId) ?? enabled[0]
  if (!provider) {
    state.setCurrentView('onboarding')
    return null
  }
  const modelId =
    (provider.id === state.selectedProviderId ? state.selectedModelId : null) ?? provider.defaultModelId
  if (!modelId) {
    state.setCurrentView('settings')
    useToastStore.getState().add({ type: 'warning', title: 'Elige un modelo', message: `${provider.name} no tiene modelo por defecto` })
    return null
  }

  // El modo chat no trabaja con carpetas: eso es cosa de Kairos Code.
  let workspace: string | null = null
  if (mode === 'code') {
    workspace = opts.workspace ?? state.codeProject ?? (await pickProjectFolder())
    if (!workspace) return null
    state.setCodeProject(workspace)
  }

  try {
    const projectId = mode === 'chat' ? opts.projectId ?? null : null
    const conv = await createConversation({ providerId: provider.id, modelId, mode, workspace, projectId })
    if (projectId) queryClient.invalidateQueries({ queryKey: ['projects'] })
    state.addConversation(conv)
    state.setActiveConversation(conv.id)
    state.setCurrentView(mode === 'code' ? 'code' : 'chat')
    queryClient.invalidateQueries({ queryKey: ['conversations'] })
    return conv
  } catch (err) {
    useToastStore.getState().add({ type: 'error', title: 'No se pudo crear la conversación', message: errorText(err) })
    return null
  }
}

/** Cambia (o elige) la carpeta del proyecto de una conversación. */
export async function changeProject(conversationId: string): Promise<void> {
  const folder = await pickProjectFolder()
  if (!folder) return
  try {
    await setConversationWorkspace(conversationId, folder)
    useAppStore.getState().updateConversation(conversationId, { workspace: folder })
    useAppStore.getState().setCodeProject(folder)
    queryClient.invalidateQueries({ queryKey: ['conversations'] })
  } catch (err) {
    useToastStore.getState().add({ type: 'error', title: 'No se pudo cambiar el proyecto', message: errorText(err) })
  }
}

/** Elige otra carpeta como proyecto actual de Kairos Code. */
export async function chooseCodeProject(): Promise<string | null> {
  const folder = await pickProjectFolder()
  if (folder) useAppStore.getState().setCodeProject(folder)
  return folder
}

/**
 * Pantalla de bienvenida de Kairos Code, lista para una sesión nueva.
 * Con `project` cambia de proyecto; sin él se queda en el último en el que se trabajó.
 */
export function openCodeHome(project?: string | null) {
  const state = useAppStore.getState()
  if (project !== undefined) state.setCodeProject(project)
  state.setActiveConversation(null)
  state.setCurrentView('code')
}

/**
 * Cambia de sección. En el chat se abre la última conversación;
 * Kairos Code empieza siempre en su bienvenida, con el último proyecto ya elegido.
 */
export function switchMode(mode: ConversationMode) {
  const state = useAppStore.getState()
  if (mode === 'code') {
    openCodeHome()
    return
  }
  const active = state.conversations.find((c) => c.id === state.activeConversationId)
  if (!active || (active.mode ?? 'chat') !== mode) {
    const last = state.conversations
      .filter((c) => (c.mode ?? 'chat') === mode && !c.archivedAt)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0]
    state.setActiveConversation(last?.id ?? null)
  }
  state.setCurrentView(mode)
}

/** Proyectos de Kairos Code (carpetas con sesiones), del más reciente al más antiguo. */
export function codeProjects(conversations: Conversation[]) {
  const byPath = new Map<string, { path: string; updatedAt: number; sessions: Conversation[] }>()
  for (const c of conversations) {
    if ((c.mode ?? 'chat') !== 'code' || !c.workspace) continue
    const p = byPath.get(c.workspace) ?? { path: c.workspace, updatedAt: 0, sessions: [] }
    p.sessions.push(c)
    p.updatedAt = Math.max(p.updatedAt, c.updatedAt)
    byPath.set(c.workspace, p)
  }
  for (const p of byPath.values()) p.sessions.sort((a, b) => b.updatedAt - a.updatedAt)
  return [...byPath.values()].sort((a, b) => b.updatedAt - a.updatedAt)
}
