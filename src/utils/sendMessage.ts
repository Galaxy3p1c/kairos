import { useAppStore } from '../stores/appStore'
import { useToastStore } from '../components/ui/Toast'
import { queryClient } from '../queryClient'
import { streamMessage, sendNotification } from './tauri'
import { startNewConversation } from './newConversation'
import { mascot } from '../components/brand/RavenMascot'
import { setToolInput, type ToolInput } from '../stores/toolInputStore'
import type { Attachment, ConversationMode } from '../types'

export interface SendOptions {
  content: string
  attachments?: Attachment[]
  /** Editar y reenviar / regenerar desde este mensaje del usuario (se borra él y lo posterior). */
  replaceFrom?: string
  /** Crear siempre una conversación nueva (ventana rápida). */
  forceNew?: boolean
  mode?: ConversationMode
  workspace?: string | null
  /** Enviar a esta conversación aunque no sea la que está abierta (mensajes en cola). */
  conversationId?: string
}

/**
 * Envía un mensaje y va mostrando la respuesta en streaming.
 * Lo usan la barra de prompts, editar/regenerar y la ventana rápida.
 * Devuelve false si no se llegó a enviar (por ejemplo, sin proveedor).
 */
export async function sendChatMessage(opts: SendOptions): Promise<boolean> {
  const state = useAppStore.getState()
  if (state.isStreaming) return false
  const content = opts.content.trim()
  const attachments = opts.attachments ?? []
  if (!content && attachments.length === 0) return false

  let convId = opts.forceNew ? null : opts.conversationId ?? state.activeConversationId
  if (!convId) {
    const mode = opts.mode ?? (state.currentView === 'code' ? 'code' : 'chat')
    const conv = await startNewConversation({ mode, workspace: opts.workspace })
    if (!conv) return false
    convId = conv.id
  }
  const cid = convId

  const store = useAppStore.getState()
  const convMode = store.conversations.find((c) => c.id === cid)?.mode ?? opts.mode ?? (store.currentView === 'code' ? 'code' : 'chat')
  const plan = convMode === 'code' && store.planMode
  const thinking = store.thinkingEnabled
  // Al editar o regenerar, la conversación se corta en ese mensaje.
  if (opts.replaceFrom) {
    const list = store.messages[cid] ?? []
    const idx = list.findIndex((m) => m.id === opts.replaceFrom)
    if (idx >= 0) store.setMessages(cid, list.slice(0, idx))
  }
  store.setEditingMessage(null)

  const now = Date.now()
  const tempUserId = `temp-user-${now}`
  const placeholderId = `streaming-${now}`
  store.addMessage(cid, { id: tempUserId, conversationId: cid, role: 'user', content, createdAt: now })
  store.addMessage(cid, { id: placeholderId, conversationId: cid, role: 'assistant', content: '', createdAt: now })
  store.setStreaming(true, placeholderId, cid)

  const st = () => useAppStore.getState()
  // Burbuja del asistente que recibe el texto ahora mismo (null entre rondas de herramientas).
  let current: string | null = placeholderId
  let text = ''
  let thought = ''
  const ensurePlaceholder = () => {
    if (current) return current
    current = `streaming-${Date.now()}`
    text = ''
    thought = ''
    st().addMessage(cid, { id: current, conversationId: cid, role: 'assistant', content: '', createdAt: Date.now() })
    st().setStreaming(true, current)
    return current
  }

  // Aviso de «compactando» (pasa a «compactada» al terminar).
  let compactToast: string | null = null
  // Los trozos se agrupan: el texto se pinta como mucho una vez por fotograma.
  let frame = 0
  // Igual con el progreso de los argumentos de herramienta.
  let toolFrame = 0
  let toolPending: ToolInput | null = null
  const clearToolInput = () => {
    if (toolFrame) cancelAnimationFrame(toolFrame)
    toolFrame = 0
    toolPending = null
    setToolInput(null)
  }
  // La barrita de contexto y el uso se actualizan con cada ronda, no solo al terminar.
  const refreshUsage = () => {
    queryClient.invalidateQueries({ queryKey: ['context'] })
    queryClient.invalidateQueries({ queryKey: ['usage'] })
  }
  const flush = () => {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    if (current) st().updateMessage(cid, current, thought ? { content: text, thinking: { blocks: [{ text: thought }], ms: 0 } } : { content: text })
  }

  await streamMessage(
    cid,
    { content, attachments, replaceFrom: opts.replaceFrom, plan, thinking },
    {
      onUser: (saved) => {
        st().updateMessage(cid, tempUserId, saved)
        refreshUsage()
      },
      onChunk: (chunk) => {
        ensurePlaceholder()
        text += chunk
        if (!frame) frame = requestAnimationFrame(flush)
      },
      onThinking: (chunk) => {
        ensurePlaceholder()
        thought += chunk
        if (!frame) frame = requestAnimationFrame(flush)
      },
      onToolInput: ({ name, chars, path }) => {
        ensurePlaceholder()
        toolPending = { conversationId: cid, name, chars, path }
        if (!toolFrame) toolFrame = requestAnimationFrame(() => {
          toolFrame = 0
          setToolInput(toolPending)
        })
      },
      onStep: (saved) => {
        flush()
        clearToolInput()
        if (current) st().updateMessage(cid, current, saved)
        else st().addMessage(cid, saved)
        current = null
        st().setStreaming(true)
        refreshUsage()
      },
      onToolApproval: (req) => {
        st().setToolApproval({ ...req, conversationId: cid })
        notifyIfAway('Kairos necesita tu permiso', req.label)
      },
      onToolStart: (id) => st().setToolRunning(id, true),
      onQuestion: (requestId, toolCallId) => {
        st().setPendingQuestion({ requestId, toolCallId, conversationId: cid })
        notifyIfAway('Kairos te pregunta algo', 'Necesita tu respuesta para seguir')
        setTimeout(() => window.dispatchEvent(new Event('kairos:focus-composer')), 30)
      },
      onCompacting: () => {
        compactToast = useToastStore.getState().add({ type: 'loading', title: 'Compactando la conversación…', message: 'El contexto está casi lleno: resumo lo anterior para seguir.' })
      },
      onCompacted: (summary) => {
        if (compactToast) useToastStore.getState().update(compactToast, { type: 'success', title: 'Conversación compactada', message: undefined })
        compactToast = null
        // El resumen va justo antes del mensaje que se está enviando.
        const list = st().messages[cid] ?? []
        const at = list.findIndex((m) => m.id === tempUserId)
        st().setMessages(cid, at >= 0 ? [...list.slice(0, at), summary, ...list.slice(at)] : [...list, summary])
        refreshUsage()
      },
      onTool: (saved) => {
        flush()
        clearToolInput()
        if (saved.toolResults?.some((r) => r.toolCallId === st().pendingQuestion?.toolCallId)) st().setPendingQuestion(null)
        saved.toolResults?.forEach((r) => st().setToolRunning(r.toolCallId, false))
        st().addMessage(cid, saved)
        ensurePlaceholder()
        refreshUsage()
      },
      onDone: (final, incomplete) => {
        flush()
        clearToolInput()
        if (incomplete) st().setIncomplete(final.id, incomplete)
        // Cortada o vacía: ni plan listo ni celebración.
        const complete = !incomplete && (!!final.content.trim() || !!final.toolCalls?.length)
        if (current) st().updateMessage(cid, current, final)
        else st().addMessage(cid, final)
        st().setStreaming(false)
        if (plan && complete) st().addPlanMessage(final.id)
        queryClient.invalidateQueries({ queryKey: ['conversations'] })
        queryClient.invalidateQueries({ queryKey: ['conversation', cid] })
        queryClient.invalidateQueries({ queryKey: ['usage'] })
        queryClient.invalidateQueries({ queryKey: ['context'] })
        queryClient.invalidateQueries({ queryKey: ['search'] })
        if (complete) mascot('happy')
        sendQueued()
        const title = st().conversations.find((c) => c.id === cid)?.title
        if (complete) notifyIfAway(title ? `Kairos respondió · ${title}` : 'Kairos respondió', final.content)
        else notifyIfAway('La respuesta quedó incompleta', title ?? 'Ábrela para continuar')
      },
      onError: (err) => {
        flush()
        clearToolInput()
        if (compactToast) useToastStore.getState().remove(compactToast)
        if (current) st().removeMessage(cid, current)
        st().setStreaming(false)
        queryClient.invalidateQueries({ queryKey: ['conversation', cid] })
        refreshUsage()
        // Si el usuario la detuvo, se envía lo que tenía en cola; si falló, se queda en cola.
        if (err === 'Respuesta detenida') sendQueued()
        if (err !== 'Respuesta detenida') {
          mascot('error')
          useToastStore.getState().add({ type: 'error', title: 'No se pudo obtener respuesta', message: err })
        }
        queryClient.invalidateQueries({ queryKey: ['conversations'] })
      },
    }
  )
  clearToolInput()
  return true
}

/** Notificación del sistema solo si Kairos no está delante (y el usuario no la ha desactivado). */
function notifyIfAway(title: string, body: string) {
  if (document.hasFocus() || !useAppStore.getState().settings.notifyOnDone) return
  const clean = body.replace(/[#*`>_~[\]()]/g, '').replace(/\s+/g, ' ').trim()
  sendNotification(title, clean.length > 140 ? clean.slice(0, 140) + '…' : clean || 'Respuesta lista').catch(() => {})
}

/** Vuelve a generar la respuesta a un mensaje del usuario. */
export function resendFrom(userMessageId: string, content?: string) {
  const state = useAppStore.getState()
  const cid = state.activeConversationId
  if (!cid) return
  const msg = state.messages[cid]?.find((m) => m.id === userMessageId)
  if (!msg) return
  // Las imágenes y archivos del mensaje original se vuelven a enviar.
  const attachments = (msg.attachments ?? []).map((a, i) => ({
    id: `${userMessageId}-${i}`,
    name: a.name,
    mimeType: a.mimeType,
    size: Math.floor(a.data.length * 0.75),
    data: `data:${a.mimeType};base64,${a.data}`,
  }))
  sendChatMessage({ content: content ?? msg.content, attachments, replaceFrom: userMessageId })
}

/** Envía el mensaje en cola (si lo hay) en cuanto Kairos queda libre. */
export function sendQueued() {
  setTimeout(() => {
    const st = useAppStore.getState()
    const q = st.queuedMessage
    if (!q || st.isStreaming) return
    st.setQueuedMessage(null)
    sendChatMessage({
      content: q.content,
      attachments: q.attachments,
      ...(q.conversationId ? { conversationId: q.conversationId } : { forceNew: true, mode: q.mode, workspace: q.workspace }),
    }).then((sent) => {
      if (!sent) useAppStore.getState().setQueuedMessage(q)
    })
  }, 60)
}
