import { useEffect, useRef, useState } from 'react'
import { Search, Plus, ChevronDown, ChevronRight, MessageSquare, Settings, Archive, X, Code2, Plug, FolderOpen, Sparkles, Pin, PinOff, Pencil, FileDown, Printer, MoreHorizontal, Trash2, FolderKanban, FolderInput, Check, ChevronLeft } from 'lucide-react'
import { togglePin, renameConversation, removeConversation, exportMarkdown, printConversation } from '../../utils/conversationActions'
import { cn, formatRelativeTime } from '../../utils/helpers'
import { Button, Input } from '../ui'
import { returnView } from '../../utils/navigation'
import { useAppStore } from '../../stores/appStore'
import { useConversations, useSettings, useProjects } from '../../hooks'
import { setConversationProject } from '../../utils/tauri'
import { queryClient } from '../../queryClient'
import type { Project } from '../../types'
import { startNewConversation, switchMode, folderName, openCodeHome, codeProjects, chooseCodeProject } from '../../utils/newConversation'
import { KairosWordmark } from '../brand/Logo'
import { UserAvatar } from '../profile/UserAvatar'
import { useQuery } from '@tanstack/react-query'
import { searchMessages, type SearchHit } from '../../utils/tauri'

export function Sidebar() {
  const {
    sidebarOpen,
    sidebarWidth,
    activeConversationId,
    setActiveConversation,
    setSidebarWidth,
    setCurrentView,
    openSettings,
    currentView,
  } = useAppStore()

  const { conversations, isLoading, createConversation, archiveConversation, deleteConversation } = useConversations()
  const { settings } = useSettings()
  const [searchQuery, setSearchQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  // ⌘K enfoca la búsqueda.
  useEffect(() => {
    const focus = () => { searchRef.current?.focus(); searchRef.current?.select() }
    window.addEventListener('kairos:focus-search', focus)
    return () => window.removeEventListener('kairos:focus-search', focus)
  }, [])
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({
    recent: true,
    archived: false,
  })

  // En Skills y Conectores se listan las conversaciones de la vista a la que se volverá.
  const backView = useAppStore(returnView)
  const mode = currentView === 'chat' || currentView === 'code' ? currentView : backView
  const q = searchQuery.toLowerCase()
  const filteredConversations = conversations.filter((c) =>
    (c.mode ?? 'chat') === mode &&
    (!q || c.title?.toLowerCase().includes(q) || c.workspace?.toLowerCase().includes(q))
  )

  // Búsqueda dentro de los mensajes (con una pequeña espera mientras se escribe).
  const [debounced, setDebounced] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setDebounced(searchQuery.trim()), 200)
    return () => clearTimeout(t)
  }, [searchQuery])
  const { data: hits = [], isFetching: searching } = useQuery({
    queryKey: ['search', debounced],
    queryFn: () => searchMessages(debounced),
    enabled: debounced.length >= 2,
    staleTime: 5_000,
  })
  const messageHits = debounced.length >= 2 && searchQuery.trim().length >= 2 ? hits : []
  const openHit = (hit: SearchHit) => {
    useAppStore.getState().setJumpToMessage(hit.messageId)
    setActiveConversation(hit.conversationId)
    setCurrentView(hit.mode === 'code' ? 'code' : 'chat')
  }

  // Chat: las conversaciones de un proyecto van dentro de él (salvo al buscar).
  const { projects: chatProjects } = useProjects()
  const groupByProject = mode === 'chat' && !q
  const inProject = (c: { projectId?: string | null }) => groupByProject && !!c.projectId && chatProjects.some((p) => p.id === c.projectId)
  const pinnedConversations = filteredConversations.filter((c) => !c.archivedAt && c.pinned && !inProject(c))
  const recentConversations = filteredConversations.filter((c) => !c.archivedAt && !c.pinned && !inProject(c))
  const [openChatProjects, setOpenChatProjects] = useState<Record<string, boolean>>({})
  const archivedConversations = filteredConversations.filter((c) => c.archivedAt)

  // Kairos Code: las sesiones van agrupadas por proyecto (carpeta), el actual primero.
  const codeProject = useAppStore((s) => s.codeProject)
  const byProject = mode === 'code' && !q
  const projects = byProject
    ? codeProjects(filteredConversations.filter((c) => !c.archivedAt))
    : []
  if (byProject && codeProject) {
    const i = projects.findIndex((p) => p.path === codeProject)
    if (i > 0) projects.unshift(...projects.splice(i, 1))
    else if (i < 0) projects.unshift({ path: codeProject, updatedAt: 0, sessions: [] })
  }
  const looseSessions = byProject ? recentConversations.filter((c) => !c.workspace) : []
  const [openProjects, setOpenProjects] = useState<Record<string, boolean>>({})
  const isProjectOpen = (path: string) => openProjects[path] ?? path === codeProject

  const handleResize = (e: React.MouseEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = sidebarWidth

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const newWidth = Math.max(240, Math.min(480, startWidth + (moveEvent.clientX - startX)))
      setSidebarWidth(newWidth)
    }

    const handleMouseUp = () => {
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
    }

    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)
  }

  if (!sidebarOpen) {
    return (
      <button
        onClick={() => useAppStore.getState().toggleSidebar()}
        className="fixed left-4 top-4 z-40 p-2 bg-surface-elevated border border-border rounded-lg shadow-lg hover:bg-border-input transition-colors"
        aria-label="Abrir sidebar"
      >
        <MessageSquare className="h-5 w-5 text-text" />
      </button>
    )
  }

  return (
    <aside
      className={cn(
        'fixed left-0 top-0 h-full bg-surface border-r border-border flex flex-col transition-all duration-fast ease z-30',
        'animate-in'
      )}
      style={{ width: sidebarWidth }}
      aria-label="Conversaciones"
    >
      {/* Header */}
      <div className="flex items-center justify-between p-4 border-b border-border">
        <KairosWordmark className="text-lg" />
        <Button
          variant="ghost"
          size="icon"
          onClick={() => useAppStore.getState().toggleSidebar()}
          aria-label="Cerrar sidebar"
          className="lg:hidden"
        >
          <X className="h-5 w-5" />
        </Button>
      </div>

      {/* Secciones */}
      <nav className="px-3 pt-3 space-y-0.5" aria-label="Secciones">
        {([
          { view: 'chat', label: 'Chat', icon: MessageSquare, onClick: () => switchMode('chat') },
          { view: 'code', label: 'Kairos Code', icon: Code2, onClick: () => switchMode('code') },
          { view: 'skills', label: 'Skills', icon: Sparkles, onClick: () => setCurrentView('skills') },
          { view: 'connectors', label: 'Conectores', icon: Plug, onClick: () => setCurrentView('connectors') },
        ] as const).map((item) => (
          <button
            key={item.view}
            onClick={item.onClick}
            className={cn(
              'w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors',
              currentView === item.view
                ? 'bg-accent/10 text-accent font-medium'
                : 'text-text-muted hover:bg-surface-elevated hover:text-text'
            )}
            aria-current={currentView === item.view ? 'page' : undefined}
          >
            <item.icon className="h-4 w-4" />
            {item.label}
          </button>
        ))}
      </nav>

      {/* New Chat Button */}
      <div className="p-3 border-b border-border">
        <Button
          variant="primary"
          className="w-full justify-start gap-3"
          onClick={() => (mode === 'code' ? openCodeHome() : startNewConversation({ mode }))}
        >
          <Plus className="h-5 w-5" />
          <span>{mode === 'code' ? 'Nueva sesión de código' : 'Nueva conversación'}</span>
        </Button>
      </div>

      {/* Search */}
      <div className="p-4 border-b border-border">
        <Input
          placeholder={mode === 'code' ? 'Buscar sesiones...' : 'Buscar conversaciones...'}
          ref={searchRef}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') { setSearchQuery(''); e.currentTarget.blur() } }}
          leftIcon={<Search className="h-4 w-4" />}
          className="max-w-full"
        />
      </div>

      {/* Conversation List */}
      <div className="flex-1 overflow-y-auto p-2">
        {isLoading ? (
          <div className="space-y-2" aria-busy="true">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-16 bg-surface-elevated rounded-lg animate-pulse" />
            ))}
          </div>
        ) : searchQuery.trim() && recentConversations.length === 0 && archivedConversations.length === 0 && pinnedConversations.length === 0 && messageHits.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center px-4 text-text-muted">
            <Search className="h-10 w-10 mb-3 opacity-50" />
            <p className="text-sm">{searching || searchQuery.trim() !== debounced ? 'Buscando…' : 'Sin resultados'}</p>
            <p className="text-xs mt-1">Se busca en los títulos y en el texto de los mensajes</p>
          </div>
        ) : projects.length === 0 && chatProjects.length === 0 && recentConversations.length === 0 && archivedConversations.length === 0 && pinnedConversations.length === 0 && messageHits.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center px-4 text-text-muted">
            <MessageSquare className="h-12 w-12 mb-4 opacity-50" />
            <p className="text-sm">{mode === 'code' ? 'No hay sesiones de código' : 'No hay conversaciones aún'}</p>
            <p className="text-xs mt-1">{mode === 'code' ? 'Abre un proyecto para empezar' : 'Haz clic en «Nueva conversación» para empezar'}</p>
            {mode === 'code' && (
              <Button variant="secondary" size="sm" className="mt-3" onClick={() => chooseCodeProject().then((f) => f && openCodeHome())}>
                <FolderOpen className="h-4 w-4 mr-1.5" /> Abrir proyecto
              </Button>
            )}
          </div>
        ) : (
          <>
            {byProject && (
              <div className="mb-4">
                <div className="flex items-center gap-2 px-2 py-1.5 text-xs font-medium text-text-muted uppercase tracking-wider">
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span className="flex-1">Proyectos ({projects.length})</span>
                  <button
                    onClick={() => chooseCodeProject().then((f) => f && openCodeHome())}
                    className="p-0.5 rounded hover:bg-surface-elevated hover:text-text transition-colors"
                    aria-label="Abrir otro proyecto"
                    title="Abrir otro proyecto"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
                <ul className="space-y-0.5" role="list">
                  {projects.map((p) => {
                    const open = isProjectOpen(p.path)
                    const current = p.path === codeProject
                    const sessions = [...p.sessions].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned))
                    return (
                      <li key={p.path}>
                        <div
                          className={cn(
                            'group flex items-center gap-1.5 rounded-lg pl-1.5 pr-1 py-1.5 text-sm transition-colors',
                            current ? 'text-text' : 'text-text-muted hover:text-text'
                          )}
                        >
                          <button
                            onClick={() => setOpenProjects((prev) => ({ ...prev, [p.path]: !open }))}
                            className="flex flex-1 min-w-0 items-center gap-1.5 text-left"
                            aria-expanded={open}
                            title={p.path}
                          >
                            {open ? <ChevronDown className="h-3.5 w-3.5 flex-shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 flex-shrink-0" />}
                            <FolderOpen className={cn('h-4 w-4 flex-shrink-0', current && 'text-accent')} />
                            <span className={cn('truncate', current && 'font-medium')}>{folderName(p.path)}</span>
                            <span className="text-xs text-text-muted flex-shrink-0">{p.sessions.length}</span>
                          </button>
                          <button
                            onClick={() => openCodeHome(p.path)}
                            className="p-1 rounded opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-surface-elevated text-text-muted hover:text-text transition"
                            aria-label={`Nueva sesión en ${folderName(p.path)}`}
                            title="Nueva sesión en este proyecto"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        {open && (
                          <ul className="space-y-1 ml-3 pl-2 border-l border-border" role="list">
                            {sessions.length === 0 && (
                              <li className="px-3 py-1.5 text-xs text-text-muted">Sin sesiones todavía</li>
                            )}
                            {sessions.map((conv) => (
                              <ConversationItem
                                key={conv.id}
                                conversation={{ ...conv, workspace: null }}
                                isActive={activeConversationId === conv.id}
                                onClick={() => { setActiveConversation(conv.id); setCurrentView(mode) }}
                                onArchive={() => archiveConversation(conv.id)}
                              />
                            ))}
                          </ul>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}

            {byProject && looseSessions.length > 0 && (
              <div className="mb-4">
                <div className="flex items-center gap-2 px-2 py-1.5 text-xs font-medium text-text-muted uppercase tracking-wider">
                  Sin proyecto ({looseSessions.length})
                </div>
                <ul className="space-y-1" role="list">
                  {looseSessions.map((conv) => (
                    <ConversationItem
                      key={conv.id}
                      conversation={conv}
                      isActive={activeConversationId === conv.id}
                      onClick={() => { setActiveConversation(conv.id); setCurrentView(mode) }}
                      onArchive={() => archiveConversation(conv.id)}
                    />
                  ))}
                </ul>
              </div>
            )}

            {groupByProject && (
              <ChatProjects
                projects={chatProjects}
                conversations={filteredConversations.filter((c) => !c.archivedAt && c.projectId)}
                open={openChatProjects}
                onToggle={(id, isOpen) => setOpenChatProjects((prev) => ({ ...prev, [id]: !isOpen }))}
                activeConversationId={activeConversationId}
                onOpen={(id) => { setActiveConversation(id); setCurrentView('chat') }}
                onArchive={(id) => archiveConversation(id)}
              />
            )}

            {!byProject && pinnedConversations.length > 0 && (
              <div className="mb-4">
                <div className="flex items-center gap-2 px-2 py-1.5 text-xs font-medium text-text-muted uppercase tracking-wider">
                  <Pin className="h-3.5 w-3.5" />
                  Fijadas
                </div>
                <ul className="space-y-1" role="list">
                  {pinnedConversations.map((conv) => (
                    <ConversationItem
                      key={conv.id}
                      conversation={conv}
                      isActive={activeConversationId === conv.id}
                      onClick={() => { setActiveConversation(conv.id); setCurrentView(mode) }}
                      onArchive={() => archiveConversation(conv.id)}
                    />
                  ))}
                </ul>
              </div>
            )}
            {!byProject && recentConversations.length > 0 && (
              <div className="mb-4">
                <button
                  onClick={() => setExpandedFolders((prev) => ({ ...prev, recent: !prev.recent }))}
                  className="flex items-center gap-2 px-2 py-1.5 text-xs font-medium text-text-muted uppercase tracking-wider hover:text-text transition-colors w-full text-left"
                  aria-expanded={expandedFolders.recent}
                >
                  {expandedFolders.recent ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  Recientes ({recentConversations.length})
                </button>
                {expandedFolders.recent && (
                  <ul className="space-y-1" role="list">
                    {recentConversations.map((conv) => (
                      <ConversationItem
                        key={conv.id}
                        conversation={conv}
                        isActive={activeConversationId === conv.id}
                        onClick={() => { setActiveConversation(conv.id); setCurrentView(mode) }}
                        onArchive={() => archiveConversation(conv.id)}
                      />
                    ))}
                  </ul>
                )}
              </div>
            )}

            {messageHits.length > 0 && (
              <div className="mb-4">
                <div className="flex items-center gap-2 px-2 py-1.5 text-xs font-medium text-text-muted uppercase tracking-wider">
                  <Search className="h-3.5 w-3.5" />
                  En los mensajes ({messageHits.length})
                </div>
                <ul className="space-y-1" role="list">
                  {messageHits.map((hit) => (
                    <li key={hit.messageId}>
                      <button
                        onClick={() => openHit(hit)}
                        className={cn(
                          'w-full text-left rounded-lg px-3 py-2 transition-colors hover:bg-surface-elevated',
                          activeConversationId === hit.conversationId && 'bg-surface-elevated'
                        )}
                      >
                        <div className="flex items-center gap-1.5 text-xs text-text-muted">
                          {hit.mode === 'code' ? <Code2 className="h-3 w-3 flex-shrink-0" /> : <MessageSquare className="h-3 w-3 flex-shrink-0" />}
                          <span className="truncate font-medium text-text">{hit.title}</span>
                          <span className="ml-auto flex-shrink-0">{formatRelativeTime(hit.createdAt)}</span>
                        </div>
                        <p className="mt-0.5 text-xs text-text-muted line-clamp-2 break-words">
                          <span className="text-text-muted/80">{hit.role === 'user' ? 'Tú: ' : 'Kairos: '}</span>
                          <Highlighted text={hit.snippet} />
                        </p>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {archivedConversations.length > 0 && (
              <div>
                <button
                  onClick={() => setExpandedFolders((prev) => ({ ...prev, archived: !prev.archived }))}
                  className="flex items-center gap-2 px-2 py-1.5 text-xs font-medium text-text-muted uppercase tracking-wider hover:text-text transition-colors w-full text-left"
                  aria-expanded={expandedFolders.archived}
                >
                  {expandedFolders.archived ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  Archivadas ({archivedConversations.length})
                </button>
                {expandedFolders.archived && (
                  <ul className="space-y-1" role="list">
                    {archivedConversations.map((conv) => (
                      <ConversationItem
                        key={conv.id}
                        conversation={conv}
                        isActive={activeConversationId === conv.id}
                        onClick={() => { setActiveConversation(conv.id); setCurrentView(mode) }}
                        onArchive={() => archiveConversation(conv.id)}
                        isArchived
                      />
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer */}
      <div className="p-4 border-t border-border">
        <div className="flex items-center gap-3">
          <button
            onClick={() => openSettings('profile')}
            className="flex-1 min-w-0 flex items-center gap-3 -m-1.5 p-1.5 rounded-lg text-left hover:bg-surface-elevated transition-colors"
            aria-label="Editar perfil"
          >
            <UserAvatar size="sm" />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-text truncate">{settings.userName || 'Tu perfil'}</span>
              <span className="block text-xs text-text-muted truncate">{settings.userName ? 'Editar perfil' : 'Pon tu nombre y foto'}</span>
            </span>
          </button>
          <Button variant="ghost" size="icon" onClick={() => openSettings('general')} aria-label="Configuración">
            <Settings className="h-5 w-5" />
          </Button>
        </div>
      </div>

      {/* Resize handle */}
      <div
        onMouseDown={handleResize}
        className="absolute right-0 top-0 bottom-0 w-1 cursor-col-resize hover:bg-accent/30 transition-colors"
        aria-label="Redimensionar panel lateral"
        role="separator"
      />
    </aside>
  )
}

interface ConversationItemProps {
  conversation: {
    id: string
    title?: string
    updatedAt: number
    archivedAt?: number
    pinned?: boolean
    workspace?: string | null
    mode?: string
    projectId?: string | null
  }
  isActive: boolean
  onClick: () => void
  onArchive: () => void
  isArchived?: boolean
}

function ConversationItem({ conversation, isActive, onClick, onArchive, isArchived }: ConversationItemProps) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [menuView, setMenuView] = useState<'main' | 'projects'>('main')
  const { projects } = useProjects()
  const [renaming, setRenaming] = useState(false)
  const [title, setTitle] = useState(conversation.title ?? '')

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', esc)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('keydown', esc)
      window.removeEventListener('resize', close)
    }
  }, [menu])

  const openMenu = (x: number, y: number) => {
    setMenuView('main')
    setMenu({ x: Math.min(x, window.innerWidth - 220), y: Math.min(y, window.innerHeight - 320) })
  }
  const moveTo = async (projectId: string | null) => {
    setMenu(null)
    await setConversationProject(conversation.id, projectId)
    useAppStore.getState().updateConversation(conversation.id, { projectId })
    queryClient.invalidateQueries({ queryKey: ['conversations'] })
    queryClient.invalidateQueries({ queryKey: ['projects'] })
  }

  const startRename = () => {
    setTitle(conversation.title ?? '')
    setRenaming(true)
  }
  const commitRename = () => {
    setRenaming(false)
    if (title.trim() && title.trim() !== conversation.title) renameConversation(conversation.id, title)
  }

  const items = [
    { label: conversation.pinned ? 'Soltar' : 'Fijar arriba', icon: conversation.pinned ? PinOff : Pin, run: () => togglePin(conversation.id, !conversation.pinned) },
    { label: 'Renombrar', icon: Pencil, run: startRename },
    ...(conversation.mode !== 'code'
      ? [{ label: 'Mover a proyecto', icon: FolderInput, run: () => setMenuView('projects'), keepOpen: true }]
      : []),
    { label: 'Exportar a Markdown', icon: FileDown, run: () => exportMarkdown(conversation.id) },
    { label: 'Imprimir o guardar PDF', icon: Printer, run: () => printConversation(conversation.id) },
    { label: isArchived ? 'Desarchivar' : 'Archivar', icon: Archive, run: onArchive },
    { label: 'Eliminar', icon: Trash2, run: () => removeConversation(conversation.id, conversation.title), danger: true },
  ]

  return (
    <li>
      <div className="relative group" onContextMenu={(e) => { e.preventDefault(); openMenu(e.clientX, e.clientY) }}>
        {renaming ? (
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename()
              if (e.key === 'Escape') setRenaming(false)
            }}
            maxLength={120}
            className="w-full px-3 py-2.5 rounded-lg bg-surface-elevated border border-accent/50 text-sm font-medium text-text outline-none"
            aria-label="Nuevo nombre"
          />
        ) : (
          <button
            onClick={onClick}
            onDoubleClick={startRename}
            className={cn(
              'w-full px-3 py-2.5 pr-9 rounded-lg text-left transition-all duration-fast',
              'hover:bg-surface-elevated',
              'focus:outline-none focus-visible:ring-2 focus-visible:ring-accent',
              isActive && 'bg-accent/10 text-accent'
            )}
            aria-current={isActive ? 'true' : 'false'}
          >
            <div className={cn('min-w-0', isActive ? 'text-accent' : 'text-text')}>
              <p className="font-medium truncate flex items-center gap-1.5">
                {conversation.pinned && <Pin className="h-3 w-3 flex-shrink-0 text-accent" />}
                <span className="truncate">{conversation.title || 'Nueva conversación'}</span>
              </p>
              <p className="text-xs text-text-muted truncate mt-0.5 flex items-center gap-1">
                {conversation.mode === 'code' && conversation.workspace && (
                  <>
                    <FolderOpen className="h-3 w-3 flex-shrink-0" />
                    <span className="truncate">{folderName(conversation.workspace)}</span>
                    <span>·</span>
                  </>
                )}
                <span className="flex-shrink-0">{formatRelativeTime(conversation.updatedAt)}</span>
              </p>
            </div>
          </button>
        )}
        {!renaming && (
          <button
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              openMenu(r.left, r.bottom + 4)
            }}
            className={cn(
              'absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded transition-opacity hover:bg-border-input text-text-muted',
              menu ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
            )}
            aria-label="Más opciones"
            aria-haspopup="menu"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        )}

        {menu && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null) }} />
            <div
              className="context-menu fixed z-50 w-52 bg-surface-elevated border border-border rounded-lg shadow-xl py-1"
              style={{ left: menu.x, top: menu.y }}
              role="menu"
            >
              {menuView === 'projects' ? (
                <ProjectPicker key="projects" projects={projects} current={conversation.projectId ?? null} onBack={() => setMenuView('main')} onPick={moveTo} onNew={() => { setMenu(null); useAppStore.getState().setEditingProject('new') }} />
              ) : items.map((it, i) => (
                <button
                  key={it.label}
                  role="menuitem"
                  onClick={() => { if (!('keepOpen' in it)) setMenu(null); it.run() }}
                  className={cn(
                    'context-menu-item w-full px-3 py-2 text-sm flex items-center gap-2.5 text-left',
                    it.danger ? 'text-danger hover:bg-danger/10' : 'text-text hover:bg-accent/10'
                  )}
                  style={{ animationDelay: `${40 + i * 25}ms` }}
                >
                  <it.icon className="h-4 w-4" />
                  {it.label}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </li>
  )
}

/** Lista de proyectos dentro del menú de una conversación. */
function ProjectPicker({ projects, current, onBack, onPick, onNew }: {
  projects: Project[]
  current: string | null
  onBack: () => void
  onPick: (id: string | null) => void
  onNew: () => void
}) {
  const row = 'context-menu-item w-full px-3 py-2 text-sm flex items-center gap-2.5 text-left text-text hover:bg-accent/10'
  return (
    <>
      <button role="menuitem" onClick={onBack} className={cn(row, 'text-text-muted')}>
        <ChevronLeft className="h-4 w-4" /> Mover a…
      </button>
      <div className="my-1 border-t border-border" />
      <div className="max-h-56 overflow-y-auto">
        {projects.map((p, i) => (
          <button key={p.id} role="menuitem" onClick={() => onPick(p.id)} className={row} style={{ animationDelay: `${40 + i * 25}ms` }}>
            <FolderKanban className="h-4 w-4 flex-shrink-0" />
            <span className="truncate flex-1">{p.name}</span>
            {current === p.id && <Check className="h-4 w-4 text-accent" />}
          </button>
        ))}
      </div>
      {current && (
        <button role="menuitem" onClick={() => onPick(null)} className={row}>
          <X className="h-4 w-4" /> Sacar del proyecto
        </button>
      )}
      <button role="menuitem" onClick={onNew} className={cn(row, 'text-accent')}>
        <Plus className="h-4 w-4" /> Nuevo proyecto…
      </button>
    </>
  )
}

/** Sección «Proyectos» del chat: cada proyecto se despliega con sus conversaciones. */
function ChatProjects({ projects, conversations, open, onToggle, activeConversationId, onOpen, onArchive }: {
  projects: Project[]
  conversations: { id: string; title?: string; updatedAt: number; pinned?: boolean; projectId?: string | null; mode?: string }[]
  open: Record<string, boolean>
  onToggle: (id: string, isOpen: boolean) => void
  activeConversationId: string | null
  onOpen: (id: string) => void
  onArchive: (id: string) => void
}) {
  const edit = useAppStore((s) => s.setEditingProject)
  return (
    <div className="mb-4">
      <div className="flex items-center gap-2 px-2 py-1.5 text-xs font-medium text-text-muted uppercase tracking-wider">
        <FolderKanban className="h-3.5 w-3.5" />
        <span className="flex-1">Proyectos{projects.length ? ` (${projects.length})` : ''}</span>
        <button
          onClick={() => edit('new')}
          className="p-0.5 rounded hover:bg-surface-elevated hover:text-text transition-colors"
          aria-label="Nuevo proyecto"
          title="Nuevo proyecto"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
      {projects.length === 0 ? (
        <button
          onClick={() => edit('new')}
          className="w-full rounded-lg px-3 py-2 text-left text-xs text-text-muted hover:bg-surface-elevated hover:text-text transition-colors"
        >
          Agrupa conversaciones con instrucciones y archivos comunes
        </button>
      ) : (
        <ul className="space-y-0.5" role="list">
          {projects.map((p) => {
            const isOpen = open[p.id] ?? conversations.some((c) => c.projectId === p.id && c.id === activeConversationId)
            const convs = conversations
              .filter((c) => c.projectId === p.id)
              .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt)
            return (
              <li key={p.id}>
                <div className="group flex items-center gap-1 rounded-lg pl-1.5 pr-1 py-1.5 text-sm text-text-muted hover:text-text transition-colors">
                  <button
                    onClick={() => onToggle(p.id, isOpen)}
                    className="flex flex-1 min-w-0 items-center gap-1.5 text-left"
                    aria-expanded={isOpen}
                    title={p.description ?? p.name}
                  >
                    <ChevronRight className={cn('h-3.5 w-3.5 flex-shrink-0 transition-transform duration-200', isOpen && 'rotate-90')} />
                    <FolderKanban className="h-4 w-4 flex-shrink-0" />
                    <span className="truncate">{p.name}</span>
                    <span className="text-xs flex-shrink-0">{convs.length}</span>
                  </button>
                  <button
                    onClick={() => edit(p.id)}
                    className="p-1 rounded opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-surface-elevated transition"
                    aria-label={`Editar ${p.name}`}
                    title="Instrucciones y archivos"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => startNewConversation({ mode: 'chat', projectId: p.id })}
                    className="p-1 rounded opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-surface-elevated transition"
                    aria-label={`Nueva conversación en ${p.name}`}
                    title="Nueva conversación en este proyecto"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
                {isOpen && (
                  <ul className="space-y-1 ml-3 pl-2 border-l border-border animate-in" role="list">
                    {convs.length === 0 && (
                      <li>
                        <button
                          onClick={() => startNewConversation({ mode: 'chat', projectId: p.id })}
                          className="w-full px-3 py-1.5 text-left text-xs text-text-muted hover:text-text"
                        >
                          Sin conversaciones · empezar una
                        </button>
                      </li>
                    )}
                    {convs.map((conv) => (
                      <ConversationItem
                        key={conv.id}
                        conversation={conv}
                        isActive={activeConversationId === conv.id}
                        onClick={() => onOpen(conv.id)}
                        onArchive={() => onArchive(conv.id)}
                      />
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** Pinta un fragmento de búsqueda resaltando lo que va entre «⟦» y «⟧». */
function Highlighted({ text }: { text: string }) {
  const parts = text.split(/(⟦[^⟧]*⟧)/g)
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('⟦') ? (
          <mark key={i} className="rounded bg-accent/25 px-0.5 text-text">{p.slice(1, -1)}</mark>
        ) : (
          <span key={i}>{p}</span>
        )
      )}
    </>
  )
}
