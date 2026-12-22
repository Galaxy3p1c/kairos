import { useEffect } from 'react'
import { listen } from '@tauri-apps/api/event'
import { useAppStore } from '../stores/appStore'
import { queryClient } from '../queryClient'
import { cancelStream } from '../utils/tauri'
import { startNewConversation } from '../utils/newConversation'
import { sendChatMessage } from '../utils/sendMessage'
import { goBack } from '../utils/navigation'
import { useToastStore } from '../components/ui/Toast'

const emit = (name: string) => window.dispatchEvent(new Event(name))

/** Lista de atajos que se muestra en Configuración → Atajos. */
export const SHORTCUTS: { action: string; keys: string }[] = [
  { action: 'Nueva conversación', keys: '⌘ N' },
  { action: 'Buscar conversaciones', keys: '⌘ K' },
  { action: 'Cambiar de modelo', keys: '⌘ /' },
  { action: 'Escribir en la barra de prompts', keys: '⌘ L' },
  { action: 'Detener la respuesta', keys: 'Esc' },
  { action: 'Editar tu último mensaje', keys: '↑ (barra vacía)' },
  { action: 'Conversación anterior / siguiente', keys: '⌘ [  ·  ⌘ ]' },
  { action: 'Mostrar u ocultar la barra lateral', keys: '⌘ B' },
  { action: 'Configuración', keys: '⌘ ,' },
  { action: 'Ventana rápida (desde cualquier app)', keys: '⌥ Espacio' },
]

/** Atajos de teclado de la ventana principal y eventos que llegan del backend. */
export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = useAppStore.getState()
      const mod = e.metaKey || e.ctrlKey
      const inChat = st.currentView === 'chat' || st.currentView === 'code'

      const streamingId = st.streamingConversationId ?? st.activeConversationId
      if (e.key === 'Escape' && st.isStreaming && streamingId && !st.toolApproval) {
        cancelStream(streamingId).catch(() => {})
        return
      }
      if (!mod || e.altKey) return
      const key = e.key.toLowerCase()

      if (key === 'n' && !e.shiftKey) {
        e.preventDefault()
        const mode = st.currentView === 'code' ? 'code' : 'chat'
        startNewConversation({ mode }).then((c) => c && setTimeout(() => emit('kairos:focus-composer'), 50))
      } else if (key === 'k') {
        e.preventDefault()
        if (!inChat) goBack()
        if (!st.sidebarOpen) st.setSidebarOpen(true)
        setTimeout(() => emit('kairos:focus-search'), 30)
      } else if (key === '/' && inChat) {
        e.preventDefault()
        emit('kairos:open-model-picker')
      } else if (key === 'l' && inChat) {
        e.preventDefault()
        emit('kairos:focus-composer')
      } else if (key === 'b') {
        e.preventDefault()
        st.toggleSidebar()
      } else if (key === ',') {
        e.preventDefault()
        st.openSettings('general')
      } else if ((key === '[' || key === ']') && inChat) {
        e.preventDefault()
        const mode = st.currentView === 'code' ? 'code' : 'chat'
        const list = st.conversations
          .filter((c) => (c.mode ?? 'chat') === mode && !c.archivedAt)
          .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt)
        if (list.length === 0) return
        const i = list.findIndex((c) => c.id === st.activeConversationId)
        const next = key === ']' ? Math.min(list.length - 1, i + 1) : Math.max(0, i < 0 ? 0 : i - 1)
        st.setActiveConversation(list[next].id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Eventos del backend: títulos automáticos y preguntas de la ventana rápida.
  useEffect(() => {
    const unlisteners: Promise<() => void>[] = []
    try {
      unlisteners.push(
        listen<{ id: string; title: string }>('conversation-title', ({ payload }) => {
          useAppStore.getState().updateConversation(payload.id, { title: payload.title })
          queryClient.invalidateQueries({ queryKey: ['conversations'] })
        }),
        listen<string>('quick-ask', ({ payload }) => {
          const st = useAppStore.getState()
          // Ocupado: la cola solo guarda un mensaje (y se podría pisar), así que se avisa
          // con el texto para que no se pierda, sin sacar al usuario de donde está.
          if (st.isStreaming) {
            useToastStore.getState().add({
              type: 'warning',
              title: 'No se envió: Kairos está respondiendo',
              message: payload,
              duration: 0,
              action: { label: 'Copiar texto', onClick: () => { navigator.clipboard.writeText(payload).catch(() => {}) } },
            })
            return
          }
          st.setCurrentView('chat')
          sendChatMessage({ content: payload, forceNew: true, mode: 'chat' })
        })
      )
    } catch {
      /* fuera de Tauri (vista previa en el navegador) */
    }
    return () => {
      unlisteners.forEach((p) => p.then((u) => u()).catch(() => {}))
    }
  }, [])
}
