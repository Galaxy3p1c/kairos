import { useRef, useState, useEffect, useCallback } from 'react'
import { cn, fileToBase64, getMimeType, isImage, isTextFile } from '../../utils/helpers'
import {
  Send, Plus, Mic, MicOff, Paperclip, X, ChevronUp, ChevronDown,
  Image as ImageIcon, FileText, Code, AlertCircle, CheckCircle, Square, ArrowUp, FolderOpen, Sparkles
} from 'lucide-react'
import { startNewConversation, changeProject, pickProjectFolder, folderName } from '../../utils/newConversation'
import { Button, Tooltip, Input } from '../ui'
import { useAppStore } from '../../stores/appStore'
import { streamMessage, cancelStream } from '../../utils/tauri'
import { useQueryClient } from '@tanstack/react-query'
import { UsageIndicator } from './UsageIndicator'
import { RavenMascot } from '../brand/RavenMascot'
import { useSkills } from '../../hooks'
import { useToast } from '../ui/Toast'

interface Attachment {
  id: string
  name: string
  mimeType: string
  size: number
  data: string // base64
  preview?: string
}

export function Composer() {
  const {
    activeConversationId,
    selectedProviderId,
    selectedModelId,
    isStreaming,
    streamingMessageId,
    addMessage,
    updateMessage,
    setStreaming,
    conversations,
    providers,
    messages,
  } = useAppStore()
  // El cuervo se posa en la barra solo antes del primer mensaje de la conversación.
  const beforeFirstPrompt = !isStreaming && (!activeConversationId || !(messages[activeConversationId]?.length))
  const queryClient = useQueryClient()
  const { error: toastError } = useToast()

  const [content, setContent] = useState('')
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [isDictating, setIsDictating] = useState(false)
  const [showAttachments, setShowAttachments] = useState(false)
  const [textareaHeight, setTextareaHeight] = useState(MIN_HEIGHT)
  const [pendingWorkspace, setPendingWorkspace] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const mirrorRef = useRef<HTMLTextAreaElement>(null)

  // Autocompletado de skills al escribir «/» al principio.
  const activeConv = conversations.find((c) => c.id === activeConversationId)
  const { skills } = useSkills(activeConv ? activeConv.workspace : pendingWorkspace)
  const [slashIndex, setSlashIndex] = useState(0)
  const [slashDismissed, setSlashDismissed] = useState(false)
  const slashQuery = /^\/([\w.:-]*)$/.exec(content)?.[1]
  const slashOptions = slashQuery !== undefined
    ? skills
        .filter((s) => s.enabled && s.name.toLowerCase().includes(slashQuery.toLowerCase()))
        .sort((a, b) => Number(!a.name.toLowerCase().startsWith(slashQuery.toLowerCase())) - Number(!b.name.toLowerCase().startsWith(slashQuery.toLowerCase())))
        .slice(0, 8)
    : []
  const slashOpen = slashOptions.length > 0 && !slashDismissed
  useEffect(() => {
    setSlashIndex(0)
    if (!content.startsWith('/')) setSlashDismissed(false)
  }, [content])
  const pickSkill = (name: string) => {
    setContent(`/${name} `)
    setSlashDismissed(true)
    textareaRef.current?.focus()
  }
  const fileInputRef = useRef<HTMLInputElement>(null)

  const canSend = !!(content.trim() || attachments.length > 0) && !isStreaming

  // Crece con el contenido (animado): se mide en un textarea espejo invisible.
  useEffect(() => {
    const mirror = mirrorRef.current
    if (!mirror) return
    mirror.value = content || ' '
    setTextareaHeight(Math.min(Math.max(mirror.scrollHeight, MIN_HEIGHT), MAX_HEIGHT))
  }, [content])

  // También al cambiar el ancho de la ventana.
  useEffect(() => {
    const mirror = mirrorRef.current
    if (!mirror) return
    const ro = new ResizeObserver(() => {
      setTextareaHeight(Math.min(Math.max(mirror.scrollHeight, MIN_HEIGHT), MAX_HEIGHT))
    })
    ro.observe(mirror)
    return () => ro.disconnect()
  }, [])

  const handleSend = async () => {
    if (!canSend) return

    const messageContent = content.trim()
    const messageAttachments = [...attachments]
    setContent('')
    setAttachments([])
    setShowAttachments(false)

    let convId = activeConversationId
    if (!convId) {
      const mode = useAppStore.getState().currentView === 'code' ? 'code' : 'chat'
      const conv = await startNewConversation({ mode, workspace: pendingWorkspace })
      if (!conv) {
        setContent(messageContent)
        return
      }
      convId = conv.id
      setPendingWorkspace(null)
    }
    const store = useAppStore.getState()
    const now = Date.now()
    const cid = convId
    const tempUserId = `temp-user-${now}`
    const placeholderId = `streaming-${now}`
    store.addMessage(convId, { id: tempUserId, conversationId: convId, role: 'user', content: messageContent, createdAt: now })
    store.addMessage(convId, { id: placeholderId, conversationId: convId, role: 'assistant', content: '', createdAt: now })
    setStreaming(true, placeholderId)

    // Burbuja del asistente que recibe el texto ahora mismo (null entre rondas de herramientas).
    let current: string | null = placeholderId
    let text = ''
    const ensurePlaceholder = () => {
      if (current) return current
      current = `streaming-${Date.now()}`
      text = ''
      useAppStore.getState().addMessage(convId, {
        id: current, conversationId: convId, role: 'assistant', content: '', createdAt: Date.now(),
      })
      setStreaming(true, current)
      return current
    }

    await streamMessage(
      convId,
      { content: messageContent, attachments: messageAttachments },
      {
        onUser: (saved) => updateMessage(convId, tempUserId, saved),
        onChunk: (chunk) => {
          const id = ensurePlaceholder()
          text += chunk
          updateMessage(convId, id, { content: text })
        },
        onStep: (saved) => {
          if (current) updateMessage(convId, current, saved)
          else useAppStore.getState().addMessage(convId, saved)
          current = null
          setStreaming(true)
        },
        onToolApproval: (req) => {
          useAppStore.getState().setToolApproval({ ...req, conversationId: convId })
        },
        onToolStart: (id) => useAppStore.getState().setToolRunning(id, true),
        onTool: (saved) => {
          const st = useAppStore.getState()
          saved.toolResults?.forEach((r) => st.setToolRunning(r.toolCallId, false))
          st.addMessage(convId, saved)
          ensurePlaceholder()
        },
        onDone: (final) => {
          if (current) updateMessage(convId, current, final)
          else useAppStore.getState().addMessage(convId, final)
          setStreaming(false)
          queryClient.invalidateQueries({ queryKey: ['conversations'] })
          queryClient.invalidateQueries({ queryKey: ['usage'] })
        },
        onError: (err) => {
          if (current) useAppStore.getState().removeMessage(convId, current)
          setStreaming(false)
          if (err !== 'Respuesta detenida') toastError('No se pudo obtener respuesta', err)
          queryClient.invalidateQueries({ queryKey: ['conversations'] })
        },
      }
    )
  }

  const handleStop = () => {
    if (activeConversationId) cancelStream(activeConversationId).catch(() => {})
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (slashOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const d = e.key === 'ArrowDown' ? 1 : -1
        setSlashIndex((i) => (i + d + slashOptions.length) % slashOptions.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        pickSkill(slashOptions[slashIndex]?.name ?? slashOptions[0].name)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setSlashDismissed(true)
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  const handleFileSelect = async (files: FileList) => {
    const newAttachments: Attachment[] = []
    for (const file of Array.from(files)) {
      const base64 = await fileToBase64(file)
      const mimeType = getMimeType(file.name)
      newAttachments.push({
        id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        name: file.name,
        mimeType,
        size: file.size,
        data: base64,
        preview: isImage(mimeType) ? base64 : undefined,
      })
    }
    setAttachments((prev) => [...prev, ...newAttachments])
    setShowAttachments(true)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const removeAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id))
  }

  const handleDictation = () => {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
      alert('Dictado por voz no soportado en este navegador')
      return
    }

    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    const recognition = new SpeechRecognition()
    recognition.lang = 'es-ES'
    recognition.continuous = true
    recognition.interimResults = true

    recognition.onstart = () => setIsDictating(true)
    recognition.onend = () => setIsDictating(false)

    recognition.onresult = (event: any) => {
      let transcript = ''
      for (let i = event.resultIndex; i < event.results.length; i++) {
        transcript += event.results[i][0].transcript
      }
      setContent(transcript)
    }

    recognition.onerror = (event: any) => {
      console.error('Speech recognition error:', event.error)
      setIsDictating(false)
    }

    if (isDictating) {
      recognition.stop()
    } else {
      recognition.start()
    }
  }

  const conversation = conversations.find((c) => c.id === activeConversationId)
  const provider = providers.find((p) => p.id === (conversation?.providerId ?? selectedProviderId))
  const modelId = conversation?.modelId ?? selectedModelId
  const workspace = conversation ? conversation.workspace : pendingWorkspace
  const isCode = (conversation?.mode ?? (useAppStore.getState().currentView === 'code' ? 'code' : 'chat')) === 'code'

  const chooseProject = async () => {
    if (activeConversationId) await changeProject(activeConversationId)
    else {
      const folder = await pickProjectFolder()
      if (folder) setPendingWorkspace(folder)
    }
  }

  const textareaClass = 'block w-full bg-transparent resize-none border-0 outline-none focus-visible:outline-none focus-visible:shadow-none text-text placeholder:text-text-muted text-[15px] leading-6 py-2 px-1 font-sans'

  return (
    <div className="px-4 pb-4 pt-2">
      <div className="max-w-3xl mx-auto relative">
        {/* Sugerencias de skills */}
        {slashOpen && (
          <div
            className="absolute bottom-full left-0 right-0 mb-2 rounded-xl border border-border bg-surface-elevated shadow-2xl p-1.5 z-40 animate-in"
            role="listbox"
            aria-label="Skills"
          >
            <div className="px-2.5 py-1.5 text-[11px] uppercase tracking-wider text-text-muted">Skills</div>
            {slashOptions.map((s, i) => (
              <button
                key={s.path}
                role="option"
                aria-selected={i === slashIndex}
                onMouseEnter={() => setSlashIndex(i)}
                onMouseDown={(e) => { e.preventDefault(); pickSkill(s.name) }}
                className={cn(
                  'w-full flex items-start gap-3 px-2.5 py-2 rounded-lg text-left transition-colors',
                  i === slashIndex ? 'bg-accent/10' : 'hover:bg-surface'
                )}
              >
                <Sparkles className={cn('h-4 w-4 mt-0.5 flex-shrink-0', i === slashIndex ? 'text-accent' : 'text-text-muted')} />
                <span className="min-w-0">
                  <span className="block font-mono text-sm text-text">/{s.name}</span>
                  <span className="block text-xs text-text-muted truncate">{s.description}</span>
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Adjuntos */}
        {attachments.length > 0 && (
          <div className="flex items-center gap-2 flex-wrap mb-2 animate-in">
            {attachments.map((att) => (
              <div key={att.id} className="flex items-center gap-2 pl-1 pr-2 py-1 bg-surface-elevated border border-border rounded-lg">
                {att.preview ? (
                  <img src={att.preview} alt={att.name} className="h-7 w-7 rounded object-cover" />
                ) : (
                  <div className="flex items-center justify-center h-7 w-7 rounded bg-border-input">
                    {isImage(att.mimeType) ? <ImageIcon className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
                  </div>
                )}
                <span className="text-sm truncate max-w-[160px]">{att.name}</span>
                <button
                  onClick={() => removeAttachment(att.id)}
                  className="text-text-muted hover:text-danger p-0.5"
                  aria-label={`Quitar ${att.name}`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Cápsula */}
        <div
          className={cn(
            'relative flex items-end gap-2 rounded-[22px] border bg-surface-elevated p-2 shadow-[0_8px_30px_rgb(0_0_0/0.25)]',
            'transition-[border-color,box-shadow] duration-200',
            'border-border-input focus-within:border-accent/50 focus-within:shadow-[0_8px_30px_rgb(0_0_0/0.25),0_0_0_3px_rgb(var(--color-accent)/0.12)]'
          )}
        >
          {beforeFirstPrompt && (
            <RavenMascot className="absolute -top-[23px] right-20 w-7 animate-in" />
          )}
          <Tooltip content="Adjuntar archivo">
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={isStreaming}
              className="h-10 w-10 flex-shrink-0 rounded-xl bg-surface hover:bg-border-input text-text flex items-center justify-center transition-colors disabled:opacity-50"
              aria-label="Adjuntar archivo"
            >
              <Plus className="h-5 w-5" />
            </button>
          </Tooltip>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            onChange={(e) => e.target.files && handleFileSelect(e.target.files)}
            className="hidden"
            accept=".txt,.md,.js,.ts,.jsx,.tsx,.py,.rs,.go,.java,.cpp,.c,.json,.yaml,.yml,.html,.css,.svg,.png,.jpg,.jpeg,.gif,.webp,.pdf"
          />

          <div className="flex-1 min-w-0 relative">
            <textarea
              ref={textareaRef}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                isStreaming ? 'Generando respuesta…'
                  : isCode ? 'Pide un cambio en el proyecto…'
                  : 'Escribe un mensaje…'
              }
              disabled={isStreaming}
              rows={1}
              className={cn(textareaClass, 'disabled:opacity-60')}
              style={{
                height: textareaHeight,
                overflowY: textareaHeight >= MAX_HEIGHT ? 'auto' : 'hidden',
                transition: 'height 220ms cubic-bezier(0.2, 0.8, 0.2, 1)',
              }}
              aria-label="Mensaje"
            />
            {/* Espejo invisible para medir la altura del texto */}
            <textarea
              ref={mirrorRef}
              tabIndex={-1}
              aria-hidden="true"
              readOnly
              rows={1}
              className={cn(textareaClass, 'absolute left-0 top-0 invisible pointer-events-none overflow-hidden')}
              style={{ height: 0 }}
            />
          </div>

          <Tooltip content={isDictating ? 'Detener dictado' : 'Dictado'}>
            <button
              onClick={handleDictation}
              disabled={isStreaming}
              className={cn(
                'h-10 w-10 flex-shrink-0 rounded-xl flex items-center justify-center transition-colors disabled:opacity-50',
                isDictating ? 'bg-danger/15 text-danger' : 'text-text-muted hover:text-text hover:bg-surface'
              )}
              aria-label={isDictating ? 'Detener dictado' : 'Iniciar dictado'}
            >
              {isDictating ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </button>
          </Tooltip>

          {isStreaming ? (
            <Tooltip content="Detener">
              <button
                onClick={handleStop}
                className="h-10 w-10 flex-shrink-0 rounded-xl bg-text text-bg flex items-center justify-center transition-transform active:scale-95"
                aria-label="Detener respuesta"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            </Tooltip>
          ) : (
            <Tooltip content="Enviar (Enter)">
              <button
                onClick={handleSend}
                disabled={!canSend}
                className={cn(
                  'h-10 w-10 flex-shrink-0 rounded-xl flex items-center justify-center transition-all duration-200 active:scale-95',
                  canSend
                    ? 'bg-accent text-on-accent shadow-[0_4px_14px_rgb(var(--color-accent)/0.35)]'
                    : 'bg-border-input text-text-muted cursor-not-allowed'
                )}
                aria-label="Enviar mensaje"
              >
                <ArrowUp className="h-5 w-5" strokeWidth={2.5} />
              </button>
            </Tooltip>
          )}
        </div>

        {/* Barra inferior: proyecto, proveedor y modelo */}
        <div className="flex items-center gap-1 mt-2 px-1 text-xs text-text-muted min-h-[28px]">
          <button
            onClick={chooseProject}
            disabled={isStreaming}
            className={cn(
              'flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-surface-elevated hover:text-text transition-colors max-w-[240px]',
              isCode && !workspace && 'text-warning'
            )}
            title={workspace ?? 'Elegir la carpeta del proyecto'}
          >
            <FolderOpen className="h-3.5 w-3.5 flex-shrink-0" />
            <span className="truncate">{workspace ? folderName(workspace) : 'Elegir proyecto'}</span>
          </button>
          {provider && (
            <span className="flex items-center gap-1.5 px-2 py-1">
              <Sparkles className="h-3.5 w-3.5 text-accent" />
              {provider.name}
            </span>
          )}
          <span className="ml-auto flex items-center gap-2 px-1">
            {isStreaming ? (
              <span className="flex items-center gap-1.5 text-accent">
                <span className="h-1.5 w-1.5 bg-accent rounded-full animate-pulse" />
                Generando…
              </span>
            ) : (
              modelId && <span className="font-mono truncate max-w-[220px]">{modelId}</span>
            )}
          </span>
          <UsageIndicator conversationId={activeConversationId} providerId={provider?.id} />
        </div>
      </div>
    </div>
  )
}

const MIN_HEIGHT = 40
const MAX_HEIGHT = 240
