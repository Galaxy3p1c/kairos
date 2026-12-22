import { useAppStore, type AppView } from '../stores/appStore'
import type { Conversation } from '../types'

export type MainView = Extract<AppView, 'chat' | 'code'>

/**
 * Vista a la que hay que volver desde Configuración, Skills o Conectores: la del modo de la
 * conversación abierta; sin conversación, la última de chat o código que se usó.
 */
export function returnView(state: {
  conversations: Conversation[]
  activeConversationId: string | null
  lastMainView: MainView
}): MainView {
  const active = state.conversations.find((c) => c.id === state.activeConversationId)
  if (!active) return state.lastMainView
  return active.mode === 'code' ? 'code' : 'chat'
}

export function goBack() {
  const state = useAppStore.getState()
  state.setCurrentView(returnView(state))
}
