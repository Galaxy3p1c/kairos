import { useRef, useEffect, useState, useCallback } from 'react'
import { cn, formatRelativeTime } from '../../utils/helpers'
import { Copy, Check, ChevronDown, Trash2, MessageSquareCode, Edit2, RefreshCw, Loader2 } from 'lucide-react'
import { useConversationMessages } from '../../hooks'
import { startNewConversation, folderName } from '../../utils/newConversation'
import { WelcomeIllustration } from '../brand/Illustrations'
import { RavenMascot } from '../brand/RavenMascot'
import { Button, Tooltip } from '../ui'
import { useAppStore } from '../../stores/appStore'
import { MarkdownRenderer } from './MarkdownRenderer'
import { CodeBlock } from './CodeBlock'
import { ArtifactViewer } from './ArtifactViewer'
import { ToolCallCard, ToolApprovalCard } from './ToolCalls'
import { UserAvatar } from '../profile/UserAvatar'
import { KairosMark } from '../brand/Logo'
import type { ToolCall, ToolResult } from '../../types'

interface MessageProps {
  message: {
    id: string
    role: 'user' | 'assistant' | 'system' | 'tool'
    content: string
    toolCalls?: ToolCall[]
    toolResults?: ToolResult[]
    tokens?: { input: number; output: number; total: number }
    createdAt: number
  }
  isStreaming?: boolean
  /** Continúa la respuesta anterior (no repite avatar ni cabecera). */
  continued?: boolean
  /** Resultados de herramientas indexados por id de llamada. */
  results?: Record<string, ToolResult>
  onRegenerate?: (messageId: string) => void
  onEdit?: (messageId: string, newContent: string) => void
  onDelete?: (messageId: string) => void
  onCopy?: (content: string) => void
}

export function Message({ message, isStreaming, continued, results = {}, onRegenerate, onEdit, onDelete, onCopy }: MessageProps) {
  const [showActions, setShowActions] = useState(false)
  const [copied, setCopied] = useState(false)
  const messageRef = useRef<HTMLDivElement>(null)

  const isUser = message.role === 'user'
  const isAssistant = message.role === 'assistant'
  const isTool = message.role === 'tool'
  const { toolApproval, runningToolIds } = useAppStore()
  const userName = useAppStore((s) => s.settings.userName?.trim())
  const hasText = message.content.trim().length > 0
  const hasCalls = !!message.toolCalls?.length

  const roleColors = {
    user: 'bg-accent/10 border-accent/20',
    assistant: 'bg-surface-elevated border-border',
    system: 'bg-warning/10 border-warning/20',
    tool: 'bg-text-muted/10 border-text-muted/20',
  }

  const roleLabels = {
    user: userName || 'Tú',
    assistant: 'Kairos',
    system: 'Sistema',
    tool: 'Herramienta',
  }

  useEffect(() => {
    if (isStreaming && messageRef.current) {
      messageRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [message.content, isStreaming])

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
          {message.tokens && (
            <span className="text-xs text-text-muted px-2 py-0.5 bg-surface rounded">
              {message.tokens.total} tokens
            </span>
          )}
        </div>}

        {(hasText || isUser || (isStreaming && !hasCalls) || (isTool && message.toolResults)) && (
          <div className={cn('prose prose-sm max-w-none', roleColors[message.role], 'rounded-lg p-4 relative')}>
            {isTool && message.toolResults ? (
              <ToolResults results={message.toolResults} />
            ) : isStreaming && !hasText ? (
              <div className="flex items-center gap-2 text-text-muted not-prose">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Pensando…</span>
              </div>
            ) : (
              <>
                <MarkdownRenderer content={message.content} isStreaming={isStreaming} />
                {isStreaming && <span className="streaming-cursor" aria-hidden="true" />}
              </>
            )}
          </div>
        )}

        {hasCalls && (
          <div className={cn('space-y-2', hasText && 'mt-2')}>
            {message.toolCalls!.map((call) => {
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

        {/* Message actions */}
        {isAssistant && hasText && !isStreaming && showActions && (
          <div className="flex items-center gap-1 mt-2 opacity-0 animate-in transition-opacity">
            {onCopy && (
              <Tooltip content="Copiar">
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => { onCopy(message.content); setCopied(true); setTimeout(() => setCopied(false), 2000) }}
                  aria-label="Copiar mensaje"
                >
                  {copied ? <Check className="h-4 w-4 text-success" /> : <Copy className="h-4 w-4" />}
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
export function ChatArea() {
  const {
    activeConversationId,
    messages,
    isStreaming,
    streamingMessageId,
    setStreaming,
    addMessage,
    updateMessage,
  } = useAppStore()

  const { conversations, currentView } = useAppStore()
  useConversationMessages(activeConversationId)
  const conversation = conversations.find(c => c.id === activeConversationId)
  const conversationMessages = messages[activeConversationId || ''] || []
  const toolApproval = useAppStore((s) => s.toolApproval)

  // Los resultados de herramientas se muestran dentro de la llamada que los pidió.
  const resultsById: Record<string, ToolResult> = {}
  for (const m of conversationMessages) {
    m.toolResults?.forEach((r) => { resultsById[r.toolCallId] = r })
  }
  const visibleMessages = conversationMessages.filter((m) => m.role !== 'tool')

  const messagesEndRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  const scrollToBottom = useCallback((smooth = true) => {
    messagesEndRef.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' })
  }, [])

  useEffect(() => {
    scrollToBottom()
  }, [conversationMessages.length, isStreaming, toolApproval, scrollToBottom])

  const handleRegenerate = (messageId: string) => {
    const msgIndex = conversationMessages.findIndex(m => m.id === messageId)
    if (msgIndex > 0) {
      const userMessage = conversationMessages[msgIndex - 1]
      if (userMessage.role === 'user') {
        // Eliminar mensaje asistente y regenerar
        const newMessages = conversationMessages.slice(0, msgIndex)
        useAppStore.getState().setMessages(activeConversationId!, newMessages)
        // Re-enviar
        // TODO: implementar regeneración real
      }
    }
  }

  const handleCopy = (content: string) => {
    navigator.clipboard.writeText(content)
    // Toast notification handled by useToast
  }

  // Pantalla de bienvenida: sin conversación abierta o antes del primer mensaje.
  if (!activeConversationId || (visibleMessages.length === 0 && !isStreaming)) {
    const isCode = currentView === 'code'
    const project = activeConversationId ? conversation?.workspace : null
    const firstName = useAppStore.getState().settings.userName?.trim().split(/\s+/)[0]
    return (
      <div className="flex-1 flex items-center justify-center p-8 overflow-y-auto">
        <div className="text-center max-w-md animate-in">
          {isCode
            ? <RavenMascot className="w-32 mx-auto mb-5" />
            : <WelcomeIllustration className="w-64 mx-auto mb-6" />}
          <h2 className="text-2xl font-semibold text-text mb-2 tracking-tight">
            {isCode ? 'Kairos Code' : `Hola${firstName ? `, ${firstName}` : ''}, ¿en qué te ayudo?`}
          </h2>
          <p className="text-text-muted mb-6">
            {isCode
              ? project
                ? `Proyecto «${folderName(project)}». Pide abajo lo que quieras cambiar: Kairos explora el código, edita archivos y ejecuta comandos con tu permiso.`
                : 'Abre la carpeta de un proyecto y pide cambios: Kairos lo explora, edita archivos y ejecuta comandos con tu permiso.'
              : 'Escribe abajo para empezar una conversación nueva, o elige una en la barra lateral.'}
          </p>
          {isCode && !project && (
            <Button variant="primary" size="lg" onClick={() => startNewConversation({ mode: 'code' })}>
              Abrir proyecto
            </Button>
          )}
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
      <div className="flex-1 overflow-y-auto p-4 space-y-4" style={{ scrollBehavior: 'smooth' }}>
        {visibleMessages.map((message, i) => (
          <Message
            key={message.id}
            message={message}
            isStreaming={isStreaming && streamingMessageId === message.id}
            continued={message.role === 'assistant' && visibleMessages[i - 1]?.role === 'assistant'}
            results={resultsById}
            onRegenerate={handleRegenerate}
            onCopy={handleCopy}
          />
        ))}

        {toolApproval && toolApproval.conversationId === activeConversationId && (
          <ToolApprovalCard request={toolApproval} />
        )}

        {/* Streaming indicator */}
        {isStreaming && streamingMessageId && !toolApproval && !conversationMessages.some(m => m.id === streamingMessageId) && (
          <div className="flex gap-3 px-4 py-3">
            <div className="flex-shrink-0 w-8 h-8 rounded-full bg-border-input flex items-center justify-center text-xs font-medium text-text-muted">
              AI
            </div>
            <div className="flex-1">
              <div className="prose prose-sm max-w-none bg-surface-elevated border border-border rounded-lg p-4">
                <div className="flex items-center gap-2 text-text-muted">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Generando respuesta...</span>
                  <span className="streaming-cursor" aria-hidden="true" />
                </div>
              </div>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Composer will be rendered separately */}
    </div>
  )
}