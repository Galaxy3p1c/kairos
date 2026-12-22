import { useRef, useEffect, useState, useCallback, useMemo } from 'react'
import { cn, formatCost, formatRelativeTime, pdfPageCount } from '../../utils/helpers'
import { Trash2, MessageSquareCode, Edit2, RefreshCw, Loader2, Undo2, Archive, ChevronDown, ArrowDown, FileText, Play, PencilLine } from 'lucide-react'
import { useConversationMessages } from '../../hooks'
import { CodeWelcome } from './CodeWelcome'
import { WelcomeIllustration } from '../brand/Illustrations'
import { Button, Tooltip } from '../ui'
import { useAppStore } from '../../stores/appStore'
import { resendFrom, sendChatMessage } from '../../utils/sendMessage'
import { revertFileChange } from '../../utils/tauri'
import { useToast } from '../ui/Toast'
import { MarkdownRenderer } from './MarkdownRenderer'
import { CodeBlock } from './CodeBlock'
import { ArtifactViewer } from './ArtifactViewer'
import { ToolCallCard, ToolApprovalCard } from './ToolCalls'
import { ThinkingIndicator, Reasoning } from './Thinking'
import { ToolInputStatus } from './ToolInputStatus'
import { useToolInputStore } from '../../stores/toolInputStore'
import { preserveLineBreaks } from '../../utils/lineBreaks'
import { QuestionCard } from './QuestionCard'
import { TaskList, tasksFromCall, type Task } from './TaskList'
import { CopyIcon } from '../ui/MorphIcons'
import { RollingNumber } from '../ui/RollingNumber'
import { UserAvatar } from '../profile/UserAvatar'
import { KairosMark } from '../brand/Logo'
import type { IncompleteReason, MessageThinking, StoredAttachment, TokenUsage, ToolCall, ToolResult } from '../../types'

interface MessageProps {
  message: {
    id: string
    conversationId: string
    role: 'user' | 'assistant' | 'system' | 'tool' | 'summary'
    content: string
    attachments?: StoredAttachment[]
    toolCalls?: ToolCall[]
    toolResults?: ToolResult[]
    tokens?: TokenUsage
    thinking?: MessageThinking
    createdAt: number
  }
  /** Tokens y coste de toda la respuesta (todas sus rondas de herramientas). */
  turnTokens?: TurnTokens
  isStreaming?: boolean
  /** Continúa la respuesta anterior (no repite avatar ni cabecera). */
  continued?: boolean
  /** Resultados de herramientas indexados por id de llamada. */
  results?: Record<string, ToolResult>
  onRegenerate?: (messageId: string) => void
  onEdit?: (messageId: string, newContent: string) => void
  /** Cambios de archivos de este turno que aún se pueden deshacer. */
  turnChanges?: ToolResult[]
  onDelete?: (messageId: string) => void
  onCopy?: (content: string) => void
  /** Lista de tareas de la respuesta (solo en el mensaje con su última versión). */
  tasks?: Task[]
  /** Texto del indicador mientras piensa. */
  thinkingLabel?: string
}

export interface TurnTokens { total: number; input: number; cacheRead: number; cost: number | null; rounds: number }

export function Message({ message, isStreaming, continued, results = {}, onRegenerate, onEdit, onDelete, onCopy, turnChanges = [], turnTokens, tasks, thinkingLabel }: MessageProps) {
  const [showActions, setShowActions] = useState(false)
  const [copied, setCopied] = useState(false)
  const messageRef = useRef<HTMLDivElement>(null)
  const editing = useAppStore((s) => s.editingMessageId === message.id)
  const busy = useAppStore((s) => s.isStreaming)
  const [undoing, setUndoing] = useState(false)
  const { success, error: toastError } = useToast()

  /** Deshace todos los cambios de archivos de la respuesta, del último al primero. */
  const undoTurn = async () => {
    setUndoing(true)
    let done = 0
    try {
      for (const r of [...turnChanges].reverse()) {
        const msg = await revertFileChange(r.messageId!, r.toolCallId)
        const st = useAppStore.getState()
        st.updateMessage(message.conversationId, msg.id, { toolResults: msg.toolResults })
        done++
      }
      success('Cambios deshechos', `${done} ${done === 1 ? 'archivo restaurado' : 'archivos restaurados'}`)
    } catch (err) {
      toastError(
        done ? `Se deshicieron ${done}, pero no todos` : 'No se pudo deshacer',
        typeof err === 'string' ? err : err instanceof Error ? err.message : undefined
      )
    } finally {
      setUndoing(false)
    }
  }

  const isUser = message.role === 'user'
  const isAssistant = message.role === 'assistant'
  const isTool = message.role === 'tool'
  const { toolApproval, runningToolIds } = useAppStore()
  const userName = useAppStore((s) => s.settings.userName?.trim())
  // Solo interesa si hay argumentos en camino; el contador lo pinta ToolInputStatus.
  const preparing = useToolInputStore((s) => !!isStreaming && s.input?.conversationId === message.conversationId)
  const hasText = message.content.trim().length > 0
  const thoughtText = message.thinking?.blocks.map((b) => b.text).filter((t) => t.trim()).join('\n\n') ?? ''
  // update_tasks no se pinta como herramienta: se ve como la lista de tareas.
  // Las preguntas (ask_user) tienen su propia tarjeta.
  const visibleCalls = (message.toolCalls ?? []).filter((c) => c.name !== 'update_tasks' && c.name !== 'ask_user')
  const questions = (message.toolCalls ?? []).filter((c) => c.name === 'ask_user')
  const hasCalls = visibleCalls.length > 0
  const hasTasks = !!tasks?.length

  const roleColors = {
    user: 'bg-accent/10 border-accent/20',
    assistant: 'bg-surface-elevated border-border',
    system: 'bg-warning/10 border-warning/20',
    tool: 'bg-text-muted/10 border-text-muted/20',
    summary: 'bg-text-muted/10 border-text-muted/20',
  }

  const roleLabels = {
    user: userName || 'Tú',
    assistant: 'Kairos',
    system: 'Sistema',
    tool: 'Herramienta',
    summary: 'Resumen',
  }

  return (
    <div
      ref={messageRef}
      className={cn(
        'flex gap-3 px-4 transition-opacity',
        continued ? 'pb-3 -mt-4' : 'py-3',
        isStreaming && 'opacity-100',
        !isStreaming && 'opacity-100'
      )}
      onMouseEnter={() => setShowActions(true)}
      onMouseLeave={() => setShowActions(false)}
      data-message-id={message.id}
    >
      {isUser ? (
        <UserAvatar size="sm" className={cn(continued && 'invisible')} />
      ) : (
        <KairosMark className={cn('w-8 h-8', continued && 'invisible')} />
      )}

      <div className="flex-1 min-w-0">
        {!continued && <div className="flex items-baseline gap-2 mb-1">
          <span className="text-sm font-medium text-text">{roleLabels[message.role]}</span>
          <span className="text-xs text-text-muted">{formatRelativeTime(message.createdAt)}</span>
          {turnTokens && turnTokens.total > 0 && (
            <span
              className="text-xs text-text-muted px-2 py-0.5 bg-surface rounded tabular-nums"
              title={[
                turnTokens.rounds > 1 ? `${turnTokens.rounds} peticiones al modelo en esta respuesta` : null,
                turnTokens.cacheRead ? `${turnTokens.cacheRead.toLocaleString('es')} tokens de entrada salieron de la caché (≈90 % más baratos)` : null,
                turnTokens.cost == null ? 'Precio del modelo desconocido: añádelo en Uso y límites' : null,
              ].filter(Boolean).join('\n') || undefined}
            >
              <RollingNumber value={turnTokens.total.toLocaleString('es')} /> tokens
              {turnTokens.cost != null && <span className="text-text"> · {formatCost(turnTokens.cost)}</span>}
              {!!turnTokens.cacheRead && (
                <span className="text-accent"> · {Math.round((turnTokens.cacheRead / Math.max(1, turnTokens.input)) * 100)} % en caché</span>
              )}
            </span>
          )}
        </div>}

        {message.attachments && message.attachments.length > 0 && (
          <MessageAttachments attachments={message.attachments} />
        )}

        {thoughtText && !isUser && (
          <Reasoning text={thoughtText} ms={message.thinking?.ms ?? 0} live={!!isStreaming && !hasText && !hasCalls && !preparing} />
        )}

        {editing ? (
          <EditBox
            initial={message.content}
            onCancel={() => useAppStore.getState().setEditingMessage(null)}
            onSave={(text) => resendFrom(message.id, text)}
          />
        ) : isStreaming && !hasText && !hasCalls && !hasTasks && !questions.length && !thoughtText ? (
          !preparing && <ThinkingIndicator label={thinkingLabel} />
        ) : (hasText || (isUser && !message.attachments?.length) || (isTool && message.toolResults)) && (
          <div
            className={cn('prose prose-sm max-w-none', isUser && 'user-text', roleColors[message.role], 'rounded-lg p-4 relative')}
            style={{ fontSize: 'var(--chat-font-size, 15px)' }}
          >
            {isTool && message.toolResults ? (
              <ToolResults results={message.toolResults} />
            ) : (
              <>
                <MarkdownRenderer content={isUser ? preserveLineBreaks(message.content) : message.content} isStreaming={isStreaming} />
                {isStreaming && !preparing && <span className="streaming-cursor" aria-hidden="true" />}
              </>
            )}
          </div>
        )}

        {hasTasks && (
          <TaskList tasks={tasks!} live={busy} className={cn(hasText && 'mt-2', hasCalls && 'mb-2')} />
        )}

        {hasCalls && (
          <div className={cn('space-y-2', hasText && !hasTasks && 'mt-2')}>
            {visibleCalls.map((call) => {
              const result = results[call.id]
              const status = result
                ? (result.isError ? 'error' : 'done')
                : runningToolIds.includes(call.id)
                  ? 'running'
                  : toolApproval?.toolCallId === call.id
                    ? 'approval'
                    : 'pending'
              return <ToolCallCard key={call.id} call={call} result={result} status={status} />
            })}
          </div>
        )}

        {preparing && <ToolInputStatus conversationId={message.conversationId} />}

        {questions.length > 0 && (
          <div className={cn('space-y-2', (hasText || hasCalls || hasTasks) && 'mt-2')}>
            {questions.map((call) => <QuestionCard key={call.id} call={call} result={results[call.id]} />)}
          </div>
        )}

        {/* Acciones del mensaje del usuario */}
        {isUser && !editing && !busy && showActions && (
          <div className="flex items-center gap-1 mt-1.5 animate-in">
            <Tooltip content="Editar y reenviar (↑)">
              <Button variant="ghost" size="icon" onClick={() => useAppStore.getState().setEditingMessage(message.id)} aria-label="Editar mensaje">
                <Edit2 className="h-4 w-4" />
              </Button>
            </Tooltip>
            <Tooltip content="Copiar">
              <Button
                variant="ghost"
                size="icon"
                onClick={() => { onCopy?.(message.content); setCopied(true); setTimeout(() => setCopied(false), 2000) }}
                aria-label="Copiar mensaje"
              >
                <CopyIcon copied={copied} className={cn('h-4 w-4', copied && 'text-success')} />
              </Button>
            </Tooltip>
          </div>
        )}

        {/* Deshacer todos los cambios de archivos de esta respuesta */}
        {isAssistant && !isStreaming && !busy && turnChanges.length > 0 && (
          <div className="mt-2">
            <Button variant="secondary" size="sm" onClick={undoTurn} disabled={undoing}>
              {undoing ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5 mr-1.5" />}
              Deshacer todos los cambios ({turnChanges.length} {turnChanges.length === 1 ? 'archivo' : 'archivos'})
            </Button>
          </div>
        )}

        {/* Message actions */}
        {isAssistant && hasText && !isStreaming && !busy && showActions && (
          <div className="flex items-center gap-1 mt-2 opacity-0 animate-in transition-opacity">
            {onCopy && (
              <Tooltip content="Copiar">
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => { onCopy(message.content); setCopied(true); setTimeout(() => setCopied(false), 2000) }}
                  aria-label="Copiar mensaje"
                >
                  <CopyIcon copied={copied} className={cn('h-4 w-4', copied && 'text-success')} />
                </Button>
              </Tooltip>
            )}
            {onRegenerate && (
              <Tooltip content="Regenerar">
                <Button variant="ghost" size="icon" onClick={() => onRegenerate(message.id)} aria-label="Regenerar">
                  <RefreshCw className="h-4 w-4" />
                </Button>
              </Tooltip>
            )}
            {onEdit && (
              <Tooltip content="Editar">
                <Button variant="ghost" size="icon" onClick={() => onEdit(message.id, message.content)} aria-label="Editar">
                  <Edit2 className="h-4 w-4" />
                </Button>
              </Tooltip>
            )}
            {onDelete && (
              <Tooltip content="Eliminar">
                <Button variant="ghost" size="icon" onClick={() => onDelete(message.id)} aria-label="Eliminar">
                  <Trash2 className="h-4 w-4" />
                </Button>
              </Tooltip>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** Cuadro para editar un mensaje propio y reenviarlo. */
function EditBox({ initial, onSave, onCancel }: { initial: string; onSave: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(initial)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 360)}px`
  }, [text])
  const canSave = text.trim().length > 0
  return (
    <div className="rounded-lg border border-accent/40 bg-surface-elevated p-3 animate-in">
      <textarea
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); onCancel() }
          if (e.key === 'Enter' && !e.shiftKey && canSave) { e.preventDefault(); onSave(text) }
        }}
        rows={1}
        className="block w-full bg-transparent resize-none outline-none focus-visible:outline-none focus-visible:shadow-none text-text leading-6"
        style={{ fontSize: 'var(--chat-font-size, 15px)' }}
        aria-label="Editar mensaje"
      />
      <div className="flex items-center justify-end gap-2 mt-2">
        <span className="text-xs text-text-muted mr-auto">Se borrará lo que viene después y Kairos responderá de nuevo</span>
        <Button variant="ghost" size="sm" onClick={onCancel}>Cancelar</Button>
        <Button variant="primary" size="sm" onClick={() => onSave(text)} disabled={!canSave}>Enviar</Button>
      </div>
    </div>
  )
}

function ToolResults({ results }: { results: ToolResult[] }) {
  return (
    <div className="space-y-2">
      {results.map((result) => (
        <div
          key={result.toolCallId}
          className={cn(
            'bg-surface border rounded p-3 text-sm',
            result.isError ? 'border-danger/30 bg-danger/10' : 'border-border'
          )}
        >
          <div className="flex items-center gap-2 mb-1">
            <MessageSquareCode className="h-4 w-4" />
            <span className="font-mono font-medium text-text-muted">{result.name}</span>
            {result.isError && <span className="text-xs text-danger">Error</span>}
          </div>
          <pre className="font-mono text-xs overflow-x-auto">{result.content}</pre>
        </div>
      ))}
    </div>
  )
}


/** Chat Area principal */
/** Separador que marca dónde se compactó la conversación; se despliega para ver el resumen. */
function CompactSummary({ content }: { content: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="py-2">
      <button
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center gap-3 text-xs text-text-muted hover:text-text transition-colors group"
        aria-expanded={open}
      >
        <span className="flex-1 h-px bg-border" />
        <span className="flex items-center gap-1.5 px-2">
          <Archive className="h-3.5 w-3.5" />
          Conversación compactada · Kairos sigue a partir del resumen
          <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} />
        </span>
        <span className="flex-1 h-px bg-border" />
      </button>
      {open && (
        <div className="mt-3 rounded-lg border border-border bg-surface-elevated p-4 prose prose-sm max-w-none animate-in">
          <MarkdownRenderer content={content} />
        </div>
      )}
    </div>
  )
}

export function ChatArea() {
  const {
    activeConversationId,
    messages,
    isStreaming: streamingAnywhere,
    streamingConversationId,
    streamingMessageId,
    setStreaming,
    addMessage,
    updateMessage,
  } = useAppStore()
  // Lo que se está generando en otra conversación no se pinta aquí.
  const isStreaming = streamingAnywhere && streamingConversationId === activeConversationId

  const { conversations, currentView } = useAppStore()
  const loadState = useConversationMessages(activeConversationId)
  const conversation = conversations.find(c => c.id === activeConversationId)
  const conversationMessages = messages[activeConversationId || ''] || []
  const toolApproval = useAppStore((s) => s.toolApproval)

  // Los resultados de herramientas se muestran dentro de la llamada que los pidió.
  const resultsById: Record<string, ToolResult> = {}
  for (const m of conversationMessages) {
    m.toolResults?.forEach((r) => { resultsById[r.toolCallId] = { ...r, messageId: m.id } })
  }
  const visibleMessages = conversationMessages.filter((m) => m.role !== 'tool')

  const containerRef = useRef<HTMLDivElement>(null)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  // Sigue el final mientras el usuario esté abajo; si sube a leer, se queda quieto.
  const stickRef = useRef(true)
  const [showJump, setShowJump] = useState(false)

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollerRef.current
    if (!el) return
    stickRef.current = true
    setShowJump(false)
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
  }, [])

  /** La rueda o el táctil hacia arriba dejan de seguir el final en el acto (antes del evento scroll). */
  const onWheel = useCallback((e: React.WheelEvent) => {
    if (e.deltaY < 0) stickRef.current = false
  }, [])

  const onScroll = useCallback(() => {
    const el = scrollerRef.current
    if (!el) return
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    stickRef.current = atBottom
    setShowJump((v) => (v === !atBottom ? v : !atBottom))
  }, [])

  // Al crecer el contenido (texto que llega, herramientas…), un único salto al final por fotograma.
  const hasContent = visibleMessages.length > 0 || isStreaming
  useEffect(() => {
    const el = scrollerRef.current
    const inner = contentRef.current
    if (!el || !inner) return
    let frame = 0
    const follow = () => {
      if (!stickRef.current || frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        // Se vuelve a mirar: el usuario puede haber subido justo antes de este fotograma.
        if (stickRef.current) el.scrollTop = el.scrollHeight
      })
    }
    const ro = new ResizeObserver(follow)
    ro.observe(inner)
    return () => {
      ro.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [activeConversationId, hasContent])

  // Al abrir una conversación, ir al final sin animación.
  useEffect(() => {
    requestAnimationFrame(() => scrollToBottom(false))
  }, [activeConversationId, scrollToBottom])

  // Resultado de búsqueda: saltar al mensaje y resaltarlo un momento.
  const jumpTo = useAppStore((s) => s.jumpToMessageId)
  useEffect(() => {
    if (!jumpTo) return
    const t = setTimeout(() => {
      const el = scrollerRef.current?.querySelector<HTMLElement>(`[data-message-id="${jumpTo}"]`)
      if (!el) return
      stickRef.current = false
      el.scrollIntoView({ block: 'center' })
      setShowJump(true)
      el.classList.add('search-hit')
      setTimeout(() => el.classList.remove('search-hit'), 2200)
      useAppStore.getState().setJumpToMessage(null)
    }, 80)
    return () => clearTimeout(t)
  }, [jumpTo, visibleMessages.length])

  // Al enviar un mensaje propio, volver a seguir el final aunque estuviera arriba.
  const lastRole = visibleMessages[visibleMessages.length - 1]?.role
  useEffect(() => {
    if (lastRole === 'user') scrollToBottom(false)
  }, [visibleMessages.length, lastRole, scrollToBottom])

  /** Regenera: vuelve a enviar el mensaje del usuario que originó esta respuesta. */
  const handleRegenerate = (messageId: string) => {
    if (streamingAnywhere) return
    const idx = conversationMessages.findIndex((m) => m.id === messageId)
    for (let k = idx - 1; k >= 0; k--) {
      if (conversationMessages[k].role === 'user') {
        resendFrom(conversationMessages[k].id)
        return
      }
    }
  }

  // Cambios de archivos pendientes de cada turno, asociados a su última respuesta.
  const turnChangesByMessage: Record<string, ToolResult[]> = {}
  {
    let pending: ToolResult[] = []
    let lastAssistant: string | null = null
    const flush = () => {
      if (lastAssistant && pending.length) turnChangesByMessage[lastAssistant] = pending
      pending = []
      lastAssistant = null
    }
    for (const m of conversationMessages) {
      if (m.role === 'user') flush()
      else if (m.role === 'assistant') lastAssistant = m.id
      else if (m.role === 'tool') {
        m.toolResults?.forEach((r) => {
          if (r.change && !r.change.reverted) pending.push({ ...r, messageId: m.id })
        })
      }
    }
    flush()
  }

  // Tokens y coste de cada respuesta completa, en la cabecera de su primer mensaje.
  const turnTokensByMessage: Record<string, TurnTokens> = {}
  {
    let head: string | null = null
    for (const m of conversationMessages) {
      if (m.role === 'user' || m.role === 'summary') head = null
      if (m.role !== 'assistant') continue
      if (!head) {
        head = m.id
        turnTokensByMessage[head] = { total: 0, input: 0, cacheRead: 0, cost: 0, rounds: 0 }
      }
      const t = turnTokensByMessage[head]
      const u = m.tokens
      if (!u) continue
      t.total += u.total
      t.input += u.input
      t.cacheRead += u.cacheRead ?? 0
      t.rounds += 1
      t.cost = t.cost == null || u.cost == null ? null : t.cost + u.cost
    }
  }

  // Lista de tareas de cada respuesta: se pinta una sola vez, en el mensaje de su última
  // actualización (así baja con el trabajo y no se repite).
  const tasksByMessage: Record<string, Task[]> = {}
  // Texto del indicador: «Revisando resultados» si en esta respuesta ya se usaron herramientas.
  const afterTools: Record<string, boolean> = {}
  {
    let last: { id: string; tasks: Task[] } | null = null
    let usedTools = false
    const flush = () => {
      if (last) tasksByMessage[last.id] = last.tasks
      last = null
      usedTools = false
    }
    for (const m of conversationMessages) {
      if (m.role === 'user' || m.role === 'summary') { flush(); continue }
      if (m.role !== 'assistant') continue
      afterTools[m.id] = usedTools
      const calls = m.toolCalls ?? []
      if (calls.length) usedTools = true
      const upd = [...calls].reverse().find((c) => c.name === 'update_tasks')
      if (upd) {
        const tasks = tasksFromCall(upd)
        if (tasks.length) last = { id: m.id, tasks }
      }
    }
    flush()
  }
  const planMode = useAppStore((s) => s.planMode)
  const planMessageIds = useAppStore((s) => s.planMessageIds)
  const incompleteById = useAppStore((s) => s.incompleteById)
  const pendingHere = useAppStore((s) => s.pendingQuestion?.conversationId === activeConversationId && !!activeConversationId)
  const lastVisible = visibleMessages[visibleMessages.length - 1]
  // Respuesta a medias: lo dice el backend, o la última no trae ni texto ni herramientas.
  const incomplete: IncompleteReason | null =
    isStreaming || pendingHere || lastVisible?.role !== 'assistant'
      ? null
      : incompleteById[lastVisible.id] ??
        (!lastVisible.content.trim() && !lastVisible.toolCalls?.length ? 'empty' : null)
  const showPlanReady = !isStreaming && !incomplete && lastVisible?.role === 'assistant' && planMessageIds.includes(lastVisible.id)
  // Envío fallido: el mensaje del usuario se quedó sin respuesta.
  const showRetry = !streamingAnywhere && !pendingHere && lastVisible?.role === 'user' && !lastVisible.id.startsWith('temp-')
  // Pasos que solo actualizaban la lista de tareas (ya pintada más abajo): no dejan fila vacía.
  const isHiddenStep = (m: (typeof visibleMessages)[number], i: number) =>
    m.role === 'assistant' &&
    visibleMessages[i - 1]?.role === 'assistant' &&
    !m.content.trim() &&
    !tasksByMessage[m.id] &&
    !(isStreaming && streamingMessageId === m.id) &&
    !(incomplete && m.id === lastVisible?.id) &&
    (m.toolCalls ?? []).every((c) => c.name === 'update_tasks')
  const handleCopy = (content: string) => {
    navigator.clipboard.writeText(content)
    // Toast notification handled by useToast
  }

  // Pantalla de bienvenida: sin conversación abierta o antes del primer mensaje.
  // Abriendo un chat anterior: mientras llegan sus mensajes, o si no se pudieron cargar.
  if (activeConversationId && visibleMessages.length === 0 && !isStreaming && !loadState.hasData) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 text-sm text-text-muted" role="status">
        {loadState.error ? (
          <>
            <p>No se pudo cargar esta conversación.</p>
            <p className="text-xs max-w-sm text-center">{String(loadState.error)}</p>
            <Button variant="secondary" size="sm" onClick={() => loadState.refetch()}>
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              Reintentar
            </Button>
          </>
        ) : (
          <>
            <Loader2 className="h-5 w-5 animate-spin text-accent" />
            <p>Cargando conversación…</p>
          </>
        )}
      </div>
    )
  }

  if (!activeConversationId || (visibleMessages.length === 0 && !isStreaming)) {
    if (currentView === 'code') return <CodeWelcome />
    const firstName = useAppStore.getState().settings.userName?.trim().split(/\s+/)[0]
    return (
      <div className="flex-1 flex items-center justify-center p-8 overflow-y-auto">
        <div className="text-center max-w-md animate-in">
          <WelcomeIllustration className="w-64 mx-auto mb-6" />
          <h2 className="text-2xl font-semibold text-text mb-2 tracking-tight">
            {`Hola${firstName ? `, ${firstName}` : ''}, ¿en qué te ayudo?`}
          </h2>
          <p className="text-text-muted mb-6">
            Escribe abajo para empezar una conversación nueva, o elige una en la barra lateral.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div
      ref={containerRef}
      className="flex-1 flex flex-col overflow-hidden"
      role="log"
      aria-live="polite"
      aria-label={`Conversación: ${conversation?.title || 'Sin título'}`}
    >
      <div className="relative flex-1 min-h-0 flex flex-col">
      <div ref={scrollerRef} onScroll={onScroll} onWheel={onWheel} className="flex-1 overflow-y-auto p-4" aria-busy={isStreaming}>
       <div ref={contentRef} className="mx-auto space-y-4" style={{ maxWidth: 'var(--chat-max-width, 48rem)' }}>
        {visibleMessages.map((message, i) => message.role === 'summary' ? (
          <CompactSummary key={message.id} content={message.content} />
        ) : isHiddenStep(message, i) ? null : (
          <Message
            key={message.id}
            message={message}
            isStreaming={isStreaming && streamingMessageId === message.id}
            continued={message.role === 'assistant' && visibleMessages[i - 1]?.role === 'assistant'}
            results={resultsById}
            onRegenerate={handleRegenerate}
            onCopy={handleCopy}
            turnChanges={turnChangesByMessage[message.id]}
            turnTokens={turnTokensByMessage[message.id]}
            tasks={tasksByMessage[message.id]}
            thinkingLabel={afterTools[message.id] ? 'Revisando resultados' : planMode && conversation?.mode === 'code' ? 'Planificando' : 'Pensando'}
          />
        ))}

        {showPlanReady && <PlanReadyCard />}

        {incomplete && !toolApproval && (
          <IncompleteCard reason={incomplete} conversationId={activeConversationId!} disabled={streamingAnywhere} />
        )}

        {showRetry && (
          <div className="ml-[3.75rem] mr-4 animate-in">
            <Button variant="secondary" size="sm" onClick={() => resendFrom(lastVisible.id)}>
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              Reintentar
            </Button>
          </div>
        )}

        {toolApproval && toolApproval.conversationId === activeConversationId && (
          <ToolApprovalCard request={toolApproval} />
        )}

        {/* Streaming indicator */}
        {isStreaming && streamingMessageId && !toolApproval && !conversationMessages.some(m => m.id === streamingMessageId) && (
          <div className="flex gap-3 px-4 py-3">
            <KairosMark className="w-8 h-8" />
            <div className="flex-1 pt-1"><ThinkingIndicator /></div>
          </div>
        )}

       </div>
      </div>
      {showJump && (
        <button
          onClick={() => scrollToBottom(true)}
          className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 rounded-full border border-border bg-surface-elevated px-3 py-1.5 text-xs text-text shadow-lg hover:bg-surface transition-colors animate-in"
        >
          <ArrowDown className="h-3.5 w-3.5" />
          {isStreaming ? 'Seguir la respuesta' : 'Ir al final'}
        </button>
      )}
      </div>

      {/* Composer will be rendered separately */}
    </div>
  )
}

/** Tras una respuesta en modo plan: ejecutarlo o seguir ajustándolo. */
function PlanReadyCard() {
  const run = () => {
    useAppStore.getState().setPlanMode(false)
    sendChatMessage({ content: 'Adelante: ejecuta el plan.' })
  }
  const refine = () => window.dispatchEvent(new Event('kairos:focus-composer'))
  return (
    <div className="ml-[3.75rem] mr-4 flex flex-wrap items-center gap-2 rounded-xl border border-accent/30 bg-accent/5 px-4 py-3 animate-in" role="region" aria-label="Plan listo">
      <div className="mr-auto">
        <p className="text-sm font-medium text-text">Plan listo</p>
        <p className="text-xs text-text-muted">Kairos no ha cambiado nada todavía.</p>
      </div>
      <Button variant="secondary" size="sm" onClick={refine}>
        <PencilLine className="h-3.5 w-3.5 mr-1.5" />
        Seguir ajustando
      </Button>
      <Button variant="primary" size="sm" onClick={run}>
        <Play className="h-3.5 w-3.5 mr-1.5" />
        Ejecutar plan
      </Button>
    </div>
  )
}

const INCOMPLETE_REASONS: Record<IncompleteReason, string> = {
  length: 'Se alcanzó el límite de longitud',
  cut: 'Se cortó la conexión',
  empty: 'El modelo no respondió nada',
}

/** Aviso bajo una respuesta que se quedó a medias. */
function IncompleteCard({ reason, conversationId, disabled }: { reason: IncompleteReason; conversationId: string; disabled: boolean }) {
  return (
    <div className="ml-[3.75rem] mr-4 flex flex-wrap items-center gap-2 rounded-xl border border-warning/30 bg-warning/5 px-4 py-3 animate-in" role="region" aria-label="Respuesta incompleta">
      <div className="mr-auto">
        <p className="text-sm font-medium text-text">La respuesta quedó incompleta</p>
        <p className="text-xs text-text-muted">{INCOMPLETE_REASONS[reason]}</p>
      </div>
      <Button
        variant="secondary"
        size="sm"
        disabled={disabled}
        onClick={() => sendChatMessage({ content: 'Continúa por donde lo dejaste.', conversationId })}
      >
        <Play className="h-3.5 w-3.5 mr-1.5" />
        Continuar
      </Button>
    </div>
  )
}

/** Archivo adjunto en un mensaje; los PDF muestran sus páginas. */
function FileChip({ att }: { att: StoredAttachment }) {
  const isPdf = att.mimeType === 'application/pdf'
  const pages = useMemo(() => (isPdf ? pdfPageCount(att.data) : 0), [isPdf, att.data])
  if (!isPdf) {
    return (
      <span className="flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2 py-1 text-xs text-text-muted">
        <FileText className="h-3.5 w-3.5" />
        {att.name}
      </span>
    )
  }
  return (
    <span className="flex items-center gap-2 rounded-lg border border-border bg-surface py-1 pl-1 pr-2.5">
      <span className="flex h-8 w-7 items-center justify-center rounded bg-danger/15 text-[9px] font-semibold text-danger">PDF</span>
      <span className="flex min-w-0 flex-col">
        <span className="max-w-[14rem] truncate text-xs text-text">{att.name}</span>
        {pages > 0 && <span className="text-[10px] text-text-muted">{pages} {pages === 1 ? 'página' : 'páginas'}</span>}
      </span>
    </span>
  )
}

/** Imágenes y archivos enviados con un mensaje. Las imágenes se abren a pantalla completa. */
function MessageAttachments({ attachments }: { attachments: StoredAttachment[] }) {
  const [open, setOpen] = useState<string | null>(null)
  const images = attachments.filter((a) => a.mimeType.startsWith('image/'))
  const files = attachments.filter((a) => !a.mimeType.startsWith('image/'))
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(null)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open])
  return (
    <div className="mb-2 flex flex-wrap gap-2">
      {images.map((a, i) => {
        const src = `data:${a.mimeType};base64,${a.data}`
        return (
          <button
            key={i}
            onClick={() => setOpen(src)}
            className="overflow-hidden rounded-lg border border-border hover:border-accent/50 transition-colors"
            aria-label={`Ver ${a.name}`}
          >
            <img src={src} alt={a.name} loading="lazy" className="max-h-48 max-w-[16rem] object-cover" />
          </button>
        )
      })}
      {files.map((a, i) => <FileChip key={`f${i}`} att={a} />)}
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-8 animate-in"
          onClick={() => setOpen(null)}
          role="dialog"
          aria-label="Imagen a pantalla completa"
        >
          <img src={open} alt="" className="max-h-full max-w-full rounded-lg shadow-2xl" />
        </div>
      )}
    </div>
  )
}
