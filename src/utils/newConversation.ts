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
  opts: { mode?: ConversationMode; workspace?: string | null } = {}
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

  let workspace = opts.workspace
  if (workspace === undefined) {
    // Reutiliza el proyecto de la conversación actual del mismo modo.
    const current = state.conversations.find((c) => c.id === state.activeConversationId)
    workspace = current && (current.mode ?? 'chat') === mode ? current.workspace ?? null : null
  }
  if (mode === 'code' && !workspace) {
    workspace = await pickProjectFolder()
    if (!workspace) return null
  }

  try {
    const conv = await createConversation({ providerId: provider.id, modelId, mode, workspace })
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
    queryClient.invalidateQueries({ queryKey: ['conversations'] })
  } catch (err) {
    useToastStore.getState().add({ type: 'error', title: 'No se pudo cambiar el proyecto', message: errorText(err) })
  }
}

/** Cambia de sección (chat / code) activando la última conversación de ese modo. */
export function switchMode(mode: ConversationMode) {
  const state = useAppStore.getState()
  const active = state.conversations.find((c) => c.id === state.activeConversationId)
  if (!active || (active.mode ?? 'chat') !== mode) {
    const last = state.conversations
      .filter((c) => (c.mode ?? 'chat') === mode && !c.archivedAt)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0]
    state.setActiveConversation(last?.id ?? null)
  }
  state.setCurrentView(mode)
}
