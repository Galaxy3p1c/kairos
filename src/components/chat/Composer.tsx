import { useRef, useState, useEffect } from 'react'
import { cn, fileToBase64, formatBytes, getMimeType, isImage, isTextFile, pdfPageCount } from '../../utils/helpers'
import {
  Send, Plus, Mic, Loader2, Paperclip, X, ChevronUp, ChevronDown,
  Image as ImageIcon, FileText, Square, ArrowUp, FolderOpen, Sparkles, AtSign, Upload, ListPlus, Clock, ClipboardList, Brain, FolderKanban,
} from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { sendChatMessage, sendQueued } from '../../utils/sendMessage'
import { startRecording, type Recording } from '../../utils/recorder'
import { prepareImage, modelSeesImages } from '../../utils/images'
import { transcribeAudio } from '../../utils/tauri'
import { PromptTemplates } from './PromptTemplates'
import { sendAnswer } from './QuestionCard'
import { ContextMeter } from './ContextMeter'
import { findCommand, matchCommands, runCommandText } from '../../utils/slashCommands'
import type { LucideIcon } from 'lucide-react'

interface SlashOption {
  key: string
  kind: 'command' | 'skill' | 'arg'
  label: string
  suffix?: string
  description: string
  icon: LucideIcon
  apply: () => void
}
import { changeProject, chooseCodeProject, folderName } from '../../utils/newConversation'
import { Tooltip } from '../ui'
import { useAppStore } from '../../stores/appStore'
import { cancelStream, listWorkspaceFiles, readWorkspaceFile } from '../../utils/tauri'
import { UsageIndicator } from './UsageIndicator'
import { ModelPicker } from './ModelPicker'
import { supportsThinking } from '../../utils/thinking'
import { PerchedRaven, mascot, mascotTrick } from '../brand/RavenMascot'
import { useSkills, useProjects, useModels } from '../../hooks'
import { useToast } from '../ui/Toast'

interface Attachment {
  id: string
  name: string
  mimeType: string
  size: number
  data: string // base64
  preview?: string
  /** Páginas, si es un PDF. */
  pages?: number
}

export function Composer() {
  const {
    activeConversationId,
    selectedProviderId,
    selectedModelId,
    isStreaming,
    conversations,
    providers,
    messages,
  } = useAppStore()
  // El cuervo se posa en la barra solo antes del primer mensaje de la conversación.
  const { error: toastError } = useToast()

  const [content, setContent] = useState('')
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [dictation, setDictation] = useState<'idle' | 'recording' | 'transcribing'>('idle')
  const [level, setLevel] = useState(0)
  const recordingRef = useRef<Recording | null>(null)
  const isDictating = dictation === 'recording'
  const [showAttachments, setShowAttachments] = useState(false)
  const [textareaHeight, setTextareaHeight] = useState(MIN_HEIGHT)
  // Sin conversación abierta: en Kairos Code se trabaja en el proyecto actual; el chat no usa carpetas.
  const viewIsCode = useAppStore((s) => s.currentView === 'code')
  const codeProject = useAppStore((s) => s.codeProject)
  const pendingWorkspace = viewIsCode ? codeProject : null
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const mirrorRef = useRef<HTMLTextAreaElement>(null)

  // Autocompletado al escribir «/»: comandos de Kairos, sus opciones y skills.
  const activeConv = conversations.find((c) => c.id === activeConversationId)
  const activeWorkspace = activeConv ? (activeConv.mode === 'code' ? activeConv.workspace ?? null : null) : pendingWorkspace
  const { skills } = useSkills(activeWorkspace)
  const [slashIndex, setSlashIndex] = useState(0)
  const [slashDismissed, setSlashDismissed] = useState(false)
  const slashListRef = useRef<HTMLDivElement>(null)
  const hasConversation = !!activeConversationId

  const finishCommand = () => {
    setContent('')
    setSlashDismissed(false)
    textareaRef.current?.focus()
  }
  const nameQuery = /^\/([^\s/]*)$/.exec(content)?.[1]
  const argMatch = /^\/(\S+) ([^\n]*)$/.exec(content)
  const argCommand = argMatch ? findCommand(argMatch[1]) : undefined
  let slashHint: string | null = null
  const slashOptions: SlashOption[] = []
  if (nameQuery !== undefined) {
    for (const c of matchCommands(nameQuery, hasConversation)) {
      slashOptions.push({
        key: `cmd-${c.name}`, kind: 'command', label: `/${c.name}`, description: c.description, icon: c.icon,
        suffix: c.args ? ` ${c.args.map((a) => a.value).join(' | ')}` : c.argHint ? (c.optionalArg ? ` [${c.argHint}]` : ` <${c.argHint}>`) : '',
        apply: () => {
          if (c.args || c.argHint) {
            setContent(`/${c.name} `)
            textareaRef.current?.focus()
          } else {
            finishCommand()
            c.run('')
          }
        },
      })
    }
    const q = nameQuery.toLowerCase()
    skills
      .filter((sk) => sk.enabled && sk.name.toLowerCase().includes(q))
      .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)))
      .slice(0, 8)
      .forEach((sk) => slashOptions.push({
        key: `skill-${sk.path}`, kind: 'skill', label: `/${sk.name}`, description: sk.description, icon: Sparkles,
        apply: () => pickSkill(sk.name),
      }))
  } else if (argCommand?.args && argMatch) {
    const q = argMatch[2].trim().toLowerCase()
    argCommand.args
      .filter((a) => !q || a.value.startsWith(q) || a.label.toLowerCase().includes(q))
      .forEach((a) => slashOptions.push({
        key: `arg-${a.value}`, kind: 'arg', label: a.value, description: a.label, icon: argCommand.icon,
        apply: () => { finishCommand(); argCommand.run(a.value) },
      }))
  } else if (argCommand?.argHint && argMatch && !argMatch[2].trim()) {
    slashHint = argCommand.optionalArg
      ? `Pulsa Enter, o añade ${argCommand.argHint} para el resumen`
      : `Escribe ${argCommand.argHint} y pulsa Enter`
  }
  const slashOpen = (slashOptions.length > 0 || !!slashHint) && !slashDismissed
  useEffect(() => {
    setSlashIndex(0)
    if (!content.startsWith('/')) setSlashDismissed(false)
  }, [content])
  useEffect(() => {
    slashListRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [slashIndex])
  const pickSkill = (name: string) => {
    setContent(`/${name} `)
    setSlashDismissed(true)
    textareaRef.current?.focus()
  }
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Se puede escribir y enviar siempre: mientras Kairos responde, el mensaje queda en cola.
  const canSend = !!(content.trim() || attachments.length > 0)
  const queued = useAppStore((s) => s.queuedMessage)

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
    // «/comando opciones»: se ejecuta en Kairos en vez de enviarse al modelo.
    if (content.trim().startsWith('/') && attachments.length === 0 && runCommandText(content, hasConversation)) {
      setContent('')
      return
    }
    const messageContent = content
    const messageAttachments = [...attachments]
    // Kairos ha hecho una pregunta en esta conversación: lo escrito es la respuesta.
    const question = useAppStore.getState().pendingQuestion
    if (question && question.conversationId === activeConversationId && messageAttachments.length === 0) {
      setContent('')
      try {
        await sendAnswer(messageContent)
      } catch (e) {
        setContent(messageContent)
        toastError('No se pudo enviar la respuesta', typeof e === 'string' ? e : String(e))
      }
      return
    }
    if (useAppStore.getState().isStreaming) {
      // Kairos está respondiendo: a la cola (si ya había algo en cola, se junta).
      const prev = useAppStore.getState().queuedMessage
      const sameConv = prev && prev.conversationId === (activeConversationId ?? null)
      useAppStore.getState().setQueuedMessage({
        conversationId: activeConversationId ?? null,
        content: sameConv ? `${prev.content}\n\n${messageContent}`.trim() : messageContent,
        attachments: sameConv ? [...prev.attachments, ...messageAttachments] : messageAttachments,
        mode: useAppStore.getState().currentView === 'code' ? 'code' : 'chat',
        workspace: activeConversationId ? undefined : pendingWorkspace,
      })
      setContent('')
      setAttachments([])
      setShowAttachments(false)
      return
    }
    setContent('')
    setAttachments([])
    setShowAttachments(false)
    const sent = await sendChatMessage({
      content: messageContent,
      attachments: messageAttachments,
      workspace: activeConversationId ? undefined : pendingWorkspace,
    })
    if (!sent) {
      setContent(messageContent)
      setAttachments(messageAttachments)
    }
  }

  // Otros componentes pueden pedir el foco o insertar texto (atajos, plantillas).
  useEffect(() => {
    const focus = () => textareaRef.current?.focus()
    const insert = (e: Event) => {
      const text = (e as CustomEvent<string>).detail
      setContent((c) => (c.trim() ? `${c.replace(/\s+$/, '')}\n\n${text}` : text))
      setTimeout(focus, 0)
    }
    window.addEventListener('kairos:focus-composer', focus)
    window.addEventListener('kairos:insert-text', insert)
    return () => {
      window.removeEventListener('kairos:focus-composer', focus)
      window.removeEventListener('kairos:insert-text', insert)
    }
  }, [])

  // Menciones de archivos del proyecto con «@».
  const [cursor, setCursor] = useState(0)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [mentionDismissed, setMentionDismissed] = useState(false)
  const mentionMatch = /(^|\s)@([^\s@]*)$/.exec(content.slice(0, cursor))
  const mentionQuery = activeConv?.mode === 'code' && activeConv.workspace && mentionMatch ? mentionMatch[2] : undefined
  const { data: projectFiles = [] } = useQuery({
    queryKey: ['workspace-files', activeConversationId, activeConv?.workspace],
    queryFn: () => listWorkspaceFiles(activeConversationId!),
    enabled: !!activeConversationId && activeConv?.mode === 'code' && !!activeConv.workspace && mentionQuery !== undefined,
    staleTime: 30_000,
  })
  const mentionOptions = mentionQuery !== undefined
    ? rankFiles(projectFiles, mentionQuery).slice(0, 8)
    : []
  const mentionOpen = mentionOptions.length > 0 && !mentionDismissed && !slashOpen
  useEffect(() => {
    setMentionIndex(0)
    if (mentionQuery === undefined) setMentionDismissed(false)
  }, [mentionQuery])

  const pickMention = async (path: string) => {
    if (!activeConversationId || !mentionMatch) return
    const start = cursor - mentionMatch[2].length - 1
    const next = `${content.slice(0, start)}@${path} ${content.slice(cursor)}`
    setContent(next)
    setMentionDismissed(true)
    const pos = start + path.length + 2
    setTimeout(() => {
      textareaRef.current?.focus()
      textareaRef.current?.setSelectionRange(pos, pos)
      setCursor(pos)
    }, 0)
    if (attachments.some((a) => a.name === path)) return
    try {
      const text = await readWorkspaceFile(activeConversationId, path)
      const data = `data:text/plain;base64,${btoa(unescape(encodeURIComponent(text)))}`
      setAttachments((prev) => [...prev, {
        id: `mention-${Date.now()}-${path}`, name: path, mimeType: 'text/plain', size: text.length, data,
      }])
    } catch (err) {
      toastError('No se pudo adjuntar', typeof err === 'string' ? err : err instanceof Error ? err.message : undefined)
    }
  }

  const handleStop = () => {
    const streamingId = useAppStore.getState().streamingConversationId ?? activeConversationId
    if (streamingId) cancelStream(streamingId).catch(() => {})
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Mayús+Tab: entrar o salir del modo plan (solo en Kairos Code).
    if (e.key === 'Tab' && e.shiftKey && !mentionOpen && isCode) {
      e.preventDefault()
      togglePlan()
      return
    }
    if (mentionOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const d = e.key === 'ArrowDown' ? 1 : -1
        setMentionIndex((i) => (i + d + mentionOptions.length) % mentionOptions.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        pickMention(mentionOptions[mentionIndex] ?? mentionOptions[0])
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setMentionDismissed(true)
        return
      }
    }
    // ↑ con la barra vacía: editar el último mensaje enviado.
    if (e.key === 'ArrowUp' && !content && !isStreaming && activeConversationId) {
      const lastUser = [...(messages[activeConversationId] ?? [])].reverse().find((m) => m.role === 'user')
      if (lastUser) {
        e.preventDefault()
        useAppStore.getState().setEditingMessage(lastUser.id)
        return
      }
    }
    if (slashOpen && slashOptions.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const d = e.key === 'ArrowDown' ? 1 : -1
        setSlashIndex((i) => (i + d + slashOptions.length) % slashOptions.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        ;(slashOptions[slashIndex] ?? slashOptions[0]).apply()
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

  const handleFileSelect = async (files: FileList | File[]) => {
    const newAttachments: Attachment[] = []
    for (const file of Array.from(files)) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        toastError('Archivo demasiado grande', `${file.name} supera los 10 MB`)
        continue
      }
      let base64 = await fileToBase64(file)
      let mimeType = file.type || getMimeType(file.name)
      let size = file.size
      if (isImage(mimeType)) {
        // Se reduce antes de enviar: menos tokens y sin pasar los límites de los proveedores.
        try {
          const img = await prepareImage(base64, mimeType)
          base64 = img.data
          mimeType = img.mimeType
          size = img.size
        } catch {
          toastError('Imagen no válida', file.name)
          continue
        }
      }
      newAttachments.push({
        id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        name: file.name || `imagen-pegada.${mimeType.split('/')[1] ?? 'png'}`,
        mimeType,
        size,
        data: base64,
        preview: isImage(mimeType) ? base64 : undefined,
        pages: mimeType === 'application/pdf' ? pdfPageCount(base64) : undefined,
      })
      if (mimeType === 'application/pdf' && pdfPageCount(base64) > 100) {
        toastError('PDF muy largo', `${file.name} tiene más de 100 páginas; algunos modelos solo leen las primeras 100`)
      }
    }
    setAttachments((prev) => [...prev, ...newAttachments])
    setShowAttachments(true)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const [dragging, setDragging] = useState(false)
  const dragDepth = useRef(0)
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files')
  const dropHandlers = {
    onDragEnter: (e: React.DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragDepth.current++
      setDragging(true)
    },
    onDragOver: (e: React.DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    },
    onDragLeave: () => {
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (dragDepth.current === 0) setDragging(false)
    },
    onDrop: (e: React.DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragDepth.current = 0
      setDragging(false)
      if (e.dataTransfer.files.length) handleFileSelect(e.dataTransfer.files)
    },
  }

  const handlePaste = (e: React.ClipboardEvent) => {
    const files = Array.from(e.clipboardData.files)
    if (files.length === 0) return
    e.preventDefault()
    handleFileSelect(files)
  }

  const removeAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id))
  }

  /** Dictado: graba con el micrófono y lo transcribe con un proveedor que entienda audio. */
  const handleDictation = async () => {
    if (dictation === 'transcribing') return
    if (dictation === 'recording') {
      const rec = recordingRef.current
      recordingRef.current = null
      if (!rec) return
      setDictation('transcribing')
      mascot('listening-off')
      try {
        const audio = await rec.stop()
        const text = audio ? await transcribeAudio(audio, navigator.language?.slice(0, 2) || 'es', provider?.id) : ''
        if (text) {
          setContent((c) => (c.trim() ? `${c.replace(/\s+$/, '')} ${text}` : text))
          textareaRef.current?.focus()
        }
      } catch (err) {
        toastError('Dictado', typeof err === 'string' ? err : err instanceof Error ? err.message : undefined)
      } finally {
        setDictation('idle')
        setLevel(0)
      }
      return
    }
    try {
      recordingRef.current = await startRecording(
        (l) => setLevel(l),
        () => window.dispatchEvent(new Event('kairos:stop-dictation')),
      )
      setDictation('recording')
      mascot('listening')
    } catch (err) {
      toastError('Dictado', err instanceof Error ? err.message : String(err))
    }
  }
  const handleDictationRef = useRef(handleDictation)
  handleDictationRef.current = handleDictation
  useEffect(() => {
    const stop = () => handleDictationRef.current()
    window.addEventListener('kairos:stop-dictation', stop)
    return () => {
      window.removeEventListener('kairos:stop-dictation', stop)
      recordingRef.current?.cancel()
      mascot('listening-off')
    }
  }, [])

  // Easter eggs: palabras que hacen reaccionar al cuervo.
  const lastEgg = useRef('')
  useEffect(() => {
    const text = content.toLowerCase()
    const egg = /\b(cuervo|cuervito|kairos)\b/.test(text) ? 'wave'
      : /\bcaf[eé](?![a-záéíóúñ])/.test(text) ? 'coffee'
      : /\b(gracias|te quiero|eres genial)\b/.test(text) ? 'heart'
      : /\b(fiesta|party)\b/.test(text) ? 'party'
      : ''
    if (egg && egg !== lastEgg.current) mascotTrick(egg as 'wave')
    lastEgg.current = egg
  }, [content])

  // Código Konami (↑↑↓↓←→←→BA): fiesta.
  useEffect(() => {
    const code = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a']
    let pos = 0
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      pos = k === code[pos] ? pos + 1 : k === code[0] ? 1 : 0
      if (pos === code.length) {
        pos = 0
        mascotTrick('party')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const conversation = conversations.find((c) => c.id === activeConversationId)
  const provider = providers.find((p) => p.id === (conversation?.providerId ?? selectedProviderId))
  const modelId = conversation?.modelId ?? selectedModelId
  const workspace = conversation ? conversation.workspace : pendingWorkspace
  const visionWarning = attachments.some((a) => isImage(a.mimeType)) && modelSeesImages(modelId) === false
  const showQueuedChip = !!queued && (queued.conversationId ?? null) === (activeConversationId ?? null)
  const isCode = (conversation?.mode ?? (viewIsCode ? 'code' : 'chat')) === 'code'
  const planMode = useAppStore((s) => s.planMode)
  const awaitingAnswer = useAppStore((s) => !!s.pendingQuestion && s.pendingQuestion.conversationId === activeConversationId)
  const togglePlan = () => useAppStore.getState().setPlanMode(!useAppStore.getState().planMode)
  const thinkingEnabled = useAppStore((s) => s.thinkingEnabled)
  // La capacidad «reasoning» solo la informa OpenRouter: solo ahí, y si el nombre no basta,
  // se pide la lista (queda en caché y la reutiliza el selector de modelos).
  const knownThinking = supportsThinking(provider?.type, modelId)
  const { models: providerModels } = useModels(provider?.id ?? null, {
    load: provider?.type === 'openrouter' && !!modelId && !knownThinking,
  })
  const canThink = knownThinking || !!providerModels.find((m) => m.id === modelId)?.capabilities?.includes('reasoning')
  const { projects: chatProjects } = useProjects()
  const chatProject = conversation?.projectId ? chatProjects.find((p) => p.id === conversation.projectId) : undefined
  const toggleThinking = () => useAppStore.getState().setThinkingEnabled(!thinkingEnabled)

  const chooseProject = async () => {
    if (activeConversationId) await changeProject(activeConversationId)
    else await chooseCodeProject()
  }

  const textareaClass = 'block w-full bg-transparent resize-none border-0 outline-none focus-visible:outline-none focus-visible:shadow-none text-text placeholder:text-text-muted text-[length:var(--chat-font-size,15px)] leading-6 py-2 px-1 font-sans'

  return (
    <div className="px-4 pb-4 pt-2" {...dropHandlers}>
      <div className="mx-auto relative" style={{ maxWidth: 'var(--chat-max-width, 48rem)' }}>
        {dragging && (
          <div className="absolute inset-0 -m-2 z-50 rounded-[26px] border-2 border-dashed border-accent bg-accent/10 backdrop-blur-sm flex items-center justify-center gap-2 text-accent font-medium pointer-events-none animate-in">
            <Upload className="h-5 w-5" /> Suelta para adjuntar
          </div>
        )}
        {/* Archivos del proyecto (@) */}
        {mentionOpen && (
          <div
            className="absolute bottom-full left-0 right-0 mb-2 rounded-xl border border-border bg-surface-elevated shadow-2xl p-1.5 z-40 animate-in"
            role="listbox"
            aria-label="Archivos del proyecto"
          >
            <div className="px-2.5 py-1.5 text-[11px] uppercase tracking-wider text-text-muted">Archivos del proyecto</div>
            {mentionOptions.map((path, i) => {
              const slash = path.lastIndexOf('/')
              return (
                <button
                  key={path}
                  role="option"
                  aria-selected={i === mentionIndex}
                  onMouseEnter={() => setMentionIndex(i)}
                  onMouseDown={(e) => { e.preventDefault(); pickMention(path) }}
                  className={cn(
                    'w-full flex items-center gap-3 px-2.5 py-1.5 rounded-lg text-left transition-colors',
                    i === mentionIndex ? 'bg-accent/10' : 'hover:bg-surface'
                  )}
                >
                  <AtSign className={cn('h-3.5 w-3.5 flex-shrink-0', i === mentionIndex ? 'text-accent' : 'text-text-muted')} />
                  <span className="min-w-0 truncate font-mono text-sm">
                    <span className="text-text">{path.slice(slash + 1)}</span>
                    {slash > 0 && <span className="text-text-muted text-xs ml-2">{path.slice(0, slash)}</span>}
                  </span>
                </button>
              )
            })}
          </div>
        )}
        {/* Comandos, opciones y skills (/) */}
        {slashOpen && (
          <div
            ref={slashListRef}
            className="absolute bottom-full left-0 right-0 mb-2 max-h-80 overflow-y-auto rounded-xl border border-border bg-surface-elevated shadow-2xl p-1.5 z-40 animate-in"
            role="listbox"
            aria-label="Comandos"
          >
            {slashHint && (
              <div className="px-2.5 py-2 text-sm text-text-muted">{slashHint}</div>
            )}
            {slashOptions.map((o, i) => {
              const header = i === 0 || slashOptions[i - 1].kind !== o.kind
                ? { command: 'Comandos', skill: 'Skills', arg: `Opciones de /${argCommand?.name ?? ''}` }[o.kind]
                : null
              const Icon = o.icon
              return (
                <div key={o.key}>
                  {header && (
                    <div className="px-2.5 pt-1.5 pb-1 text-[11px] uppercase tracking-wider text-text-muted">{header}</div>
                  )}
                  <button
                    role="option"
                    aria-selected={i === slashIndex}
                    onMouseEnter={() => setSlashIndex(i)}
                    onMouseDown={(e) => { e.preventDefault(); o.apply() }}
                    className={cn(
                      'w-full flex items-center gap-3 px-2.5 py-1.5 rounded-lg text-left transition-colors',
                      i === slashIndex ? 'bg-accent/10' : 'hover:bg-surface'
                    )}
                  >
                    <Icon className={cn('h-4 w-4 flex-shrink-0', i === slashIndex ? 'text-accent' : 'text-text-muted')} />
                    <span className="min-w-0 flex-1 flex items-baseline gap-3">
                      <span className="flex-shrink-0 font-mono text-sm text-text">
                        {o.label}
                        {o.suffix && <span className="text-text-muted/60">{o.suffix}</span>}
                      </span>
                      <span className="text-xs text-text-muted truncate">{o.description}</span>
                    </span>
                  </button>
                </div>
              )
            })}
          </div>
        )}

        {/* Adjuntos */}
        {attachments.length > 0 && (
          <div className="flex items-center gap-2 flex-wrap mb-2 animate-in">
            {attachments.map((att) => (
              <div key={att.id} className="flex items-center gap-2 pl-1 pr-2 py-1 bg-surface-elevated border border-border rounded-lg">
                {att.preview ? (
                  <img src={att.preview} alt={att.name} className="h-10 w-10 rounded object-cover" />
                ) : (
                  <div className={cn(
                    'flex items-center justify-center h-7 w-7 rounded',
                    att.mimeType === 'application/pdf' ? 'bg-danger/15 text-danger' : 'bg-border-input',
                  )}>
                    {isImage(att.mimeType) ? <ImageIcon className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
                  </div>
                )}
                <span className="flex flex-col min-w-0">
                  <span className="text-sm truncate max-w-[160px]">{att.name}</span>
                  {att.pages !== undefined && (
                    <span className="text-[10px] leading-tight text-text-muted">
                      PDF · {att.pages > 0 ? `${att.pages} ${att.pages === 1 ? 'página' : 'páginas'}` : formatBytes(att.size)}
                    </span>
                  )}
                </span>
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

        {visionWarning && (
          <div className="mb-2 flex items-center gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-text animate-in" role="alert">
            <ImageIcon className="h-3.5 w-3.5 flex-shrink-0 text-warning" />
            El modelo elegido ({modelId}) seguramente no entiende imágenes. Cambia a uno con visión (Claude, Gemini, GPT-4o…).
          </div>
        )}

        {/* Mensaje en cola */}
        {showQueuedChip && queued && (
          <div className="mb-2 flex items-center gap-2 rounded-xl border border-accent/30 bg-accent/5 px-3 py-2 text-xs animate-in" role="status">
            <Clock className="h-3.5 w-3.5 flex-shrink-0 text-accent" />
            <span className="text-text-muted flex-shrink-0">{isStreaming ? 'Se enviará al terminar:' : 'En cola:'}</span>
            <span className="min-w-0 flex-1 truncate text-text">
              {queued.content || `${queued.attachments.length} adjunto(s)`}
            </span>
            <button
              onClick={() => {
                useAppStore.getState().setQueuedMessage(null)
                setContent((c) => (c.trim() ? `${queued.content}\n\n${c}` : queued.content))
                setAttachments((a) => [...queued.attachments, ...a])
                textareaRef.current?.focus()
              }}
              className="text-text-muted hover:text-text"
            >
              Editar
            </button>
            {!isStreaming && (
              <button onClick={() => sendQueued()} className="text-accent hover:underline">Enviar ahora</button>
            )}
            <button
              onClick={() => useAppStore.getState().setQueuedMessage(null)}
              className="p-0.5 text-text-muted hover:text-text"
              aria-label="Quitar de la cola"
            >
              <X className="h-3.5 w-3.5" />
            </button>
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
          {!mentionOpen && !slashOpen && !dragging && !showQueuedChip && !visionWarning && (
            <PerchedRaven className="absolute -top-[33px] left-16 right-16 h-[33px] animate-in" />
          )}
          <Tooltip content="Adjuntar archivo">
            <button
              onClick={() => fileInputRef.current?.click()}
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
              onChange={(e) => { setContent(e.target.value); setCursor(e.target.selectionStart) }}
              onSelect={(e) => setCursor(e.currentTarget.selectionStart)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={
                awaitingAnswer
                  ? 'Escribe tu respuesta a la pregunta de Kairos…'
                  : isStreaming
                  ? 'Escribe el siguiente mensaje: se enviará al terminar'
                  : !content && !hasConversation ? 'Escribe un mensaje… (/ para ver los comandos)'
                  : isCode && planMode ? 'Describe lo que quieres: Kairos propondrá un plan sin cambiar nada'
                  : isCode ? 'Pide un cambio en el proyecto… (@ para mencionar archivos)'
                  : 'Escribe un mensaje…'
              }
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

          <Tooltip content={isDictating ? 'Parar y transcribir' : dictation === 'transcribing' ? 'Transcribiendo…' : 'Dictado por voz'}>
            <button
              onClick={handleDictation}
              disabled={dictation === 'transcribing'}
              className={cn(
                'relative h-10 flex-shrink-0 rounded-xl flex items-center justify-center gap-1.5 transition-all',
                isDictating ? 'w-auto px-2.5 bg-danger/15 text-danger' : 'w-10',
                dictation === 'idle' && 'text-text-muted hover:text-text hover:bg-surface',
                dictation === 'transcribing' && 'text-accent'
              )}
              aria-label={isDictating ? 'Parar el dictado y transcribir' : dictation === 'transcribing' ? 'Transcribiendo' : 'Iniciar dictado'}
            >
              {dictation === 'transcribing' ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : isDictating ? (
                <>
                  <span className="flex items-center gap-[2px] h-4" aria-hidden>
                    {[0.6, 1, 0.75, 0.9, 0.5].map((k, i) => (
                      <span
                        key={i}
                        className="w-[3px] rounded-full bg-danger transition-[height] duration-75"
                        style={{ height: `${Math.max(3, Math.min(16, level * 16 * k + 3))}px` }}
                      />
                    ))}
                  </span>
                  <Square className="h-3 w-3 fill-current" />
                </>
              ) : (
                <Mic className="h-5 w-5" />
              )}
            </button>
          </Tooltip>

          {isStreaming && canSend && (
            <Tooltip content={awaitingAnswer ? 'Responder (Enter)' : 'Enviar al terminar (Enter)'}>
              <button
                onClick={handleSend}
                className="h-10 w-10 flex-shrink-0 rounded-xl bg-accent text-on-accent flex items-center justify-center transition-transform active:scale-95"
                aria-label={awaitingAnswer ? 'Enviar la respuesta a Kairos' : 'Poner en cola para enviar al terminar'}
              >
                {awaitingAnswer ? <ArrowUp className="h-5 w-5" strokeWidth={2.5} /> : <ListPlus className="h-5 w-5" />}
              </button>
            </Tooltip>
          )}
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
        <div data-code={isCode} className="composer-bar flex items-center gap-1 mt-2 px-1 text-xs text-text-muted min-h-[28px]">
          {isCode && (
          <button
            onClick={chooseProject}
            disabled={isStreaming}
            className={cn(
              'flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-surface-elevated hover:text-text transition-colors min-w-[3.5rem] max-w-[240px]',
              isCode && !workspace && 'text-warning'
            )}
            title={workspace ?? 'Elegir la carpeta del proyecto'}
          >
            <FolderOpen className="h-3.5 w-3.5 flex-shrink-0" />
            <span className="truncate">{workspace ? folderName(workspace) : 'Elegir proyecto'}</span>
          </button>
          )}
          {!isCode && chatProject && (
            <Tooltip className="min-w-[3.5rem]" content="Proyecto: sus instrucciones y archivos se añaden a esta conversación">
              <button
                type="button"
                onClick={() => useAppStore.getState().setEditingProject(chatProject.id)}
                className="flex items-center gap-1.5 px-2 py-1 rounded-md text-accent hover:bg-surface-elevated transition-colors max-w-full sm:max-w-[180px]"
                title={chatProject.name}
              >
                <FolderKanban className="h-3.5 w-3.5 flex-shrink-0" />
                <span className="truncate">{chatProject.name}</span>
              </button>
            </Tooltip>
          )}
          <ModelPicker providerId={provider?.id ?? null} modelId={modelId ?? null} disabled={isStreaming} />
          {canThink && (
            <Tooltip className="flex-shrink-0" content={thinkingEnabled ? 'Pensamiento extendido activado: razona antes de responder (/think)' : 'Pensamiento extendido: más lento, mejor en problemas difíciles (/think)'}>
              <button
                type="button"
                onClick={toggleThinking}
                aria-pressed={thinkingEnabled}
                aria-label="Pensar"
                className={cn(
                  'flex items-center gap-1.5 px-2 py-1 rounded-md transition-colors',
                  thinkingEnabled ? 'bg-accent/15 text-accent' : 'hover:bg-surface-elevated hover:text-text'
                )}
              >
                <Brain className="h-3.5 w-3.5" />
                <span className="cb-hide-md">Pensar</span>
              </button>
            </Tooltip>
          )}
          <PromptTemplates current={content} disabled={isStreaming} />
          {isCode && (
            <Tooltip className="flex-shrink-0" content={planMode ? 'Modo plan: propone un plan sin cambiar nada (Mayús+Tab para salir)' : 'Modo plan: primero un plan, luego los cambios (Mayús+Tab)'}>
              <button
                type="button"
                onClick={togglePlan}
                aria-pressed={planMode}
                aria-label="Plan"
                className={cn(
                  'flex items-center gap-1.5 px-2 py-1 rounded-md transition-colors',
                  planMode ? 'bg-accent/15 text-accent' : 'hover:bg-surface-elevated hover:text-text'
                )}
              >
                <ClipboardList className="h-3.5 w-3.5" />
                {/* Activo, el nombre se ve siempre que quepa: cambia lo que hará el siguiente mensaje. */}
                <span className={planMode ? 'cb-hide-sm' : 'cb-hide-md'}>Plan</span>
              </button>
            </Tooltip>
          )}
          <span className="ml-auto" aria-hidden="true" />
          <ContextMeter conversationId={activeConversationId} />
          <UsageIndicator conversationId={activeConversationId} providerId={provider?.id} />
        </div>
      </div>
    </div>
  )
}

const MIN_HEIGHT = 40
const MAX_HEIGHT = 240
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024

/** Ordena rutas por parecido: primero el nombre que empieza igual, luego las que lo contienen. */
function rankFiles(files: string[], query: string): string[] {
  const q = query.toLowerCase()
  if (!q) return files.slice(0, 8)
  const scored: [number, string][] = []
  for (const f of files) {
    const lower = f.toLowerCase()
    const name = lower.slice(lower.lastIndexOf('/') + 1)
    const score = name.startsWith(q) ? 0 : name.includes(q) ? 1 : lower.includes(q) ? 2 : -1
    if (score >= 0) scored.push([score * 1000 + f.length, f])
  }
  return scored.sort((a, b) => a[0] - b[0]).map(([, f]) => f)
}
