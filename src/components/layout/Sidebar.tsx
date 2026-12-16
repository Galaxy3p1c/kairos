import { useState } from 'react'
import { Search, Plus, ChevronDown, ChevronRight, MessageSquare, Settings, Archive, X, Code2, Plug, FolderOpen, Sparkles } from 'lucide-react'
import { cn, formatRelativeTime } from '../../utils/helpers'
import { Button, Input } from '../ui'
import { useAppStore } from '../../stores/appStore'
import { useConversations, useSettings } from '../../hooks'
import { startNewConversation, switchMode, folderName } from '../../utils/newConversation'
import { KairosWordmark } from '../brand/Logo'
import { UserAvatar } from '../profile/UserAvatar'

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
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({
    recent: true,
    archived: false,
  })

  const mode = currentView === 'code' ? 'code' : 'chat'
  const q = searchQuery.toLowerCase()
  const filteredConversations = conversations.filter((c) =>
    (c.mode ?? 'chat') === mode &&
    (!q || c.title?.toLowerCase().includes(q) || c.workspace?.toLowerCase().includes(q))
  )

  const recentConversations = filteredConversations.filter((c) => !c.archivedAt)
  const archivedConversations = filteredConversations.filter((c) => c.archivedAt)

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
          onClick={() => startNewConversation({ mode })}
        >
          <Plus className="h-5 w-5" />
          <span>{mode === 'code' ? 'Nueva sesión de código' : 'Nueva conversación'}</span>
        </Button>
      </div>

      {/* Search */}
      <div className="p-4 border-b border-border">
        <Input
          placeholder={mode === 'code' ? 'Buscar sesiones...' : 'Buscar conversaciones...'}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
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
        ) : recentConversations.length === 0 && archivedConversations.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center px-4 text-text-muted">
            <MessageSquare className="h-12 w-12 mb-4 opacity-50" />
            <p className="text-sm">{mode === 'code' ? 'No hay sesiones de código' : 'No hay conversaciones aún'}</p>
            <p className="text-xs mt-1">{mode === 'code' ? 'Abre un proyecto para empezar' : 'Haz clic en «Nueva conversación» para empezar'}</p>
          </div>
        ) : (
          <>
            {recentConversations.length > 0 && (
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
                        onDelete={() => deleteConversation(conv.id)}
                      />
                    ))}
                  </ul>
                )}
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
                        onDelete={() => deleteConversation(conv.id)}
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
    workspace?: string | null
  }
  isActive: boolean
  onClick: () => void
  onArchive: () => void
  onDelete: () => void
  isArchived?: boolean
}

function ConversationItem({ conversation, isActive, onClick, onArchive, onDelete, isArchived }: ConversationItemProps) {
  const [showMenu, setShowMenu] = useState(false)

  return (
    <li>
      <div className="relative">
        <button
          onClick={onClick}
          className={cn(
            'w-full px-3 py-2.5 rounded-lg text-left transition-all duration-fast',
            'hover:bg-surface-elevated',
            'focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-2 focus:ring-offset-surface',
            isActive && 'bg-accent/10 text-accent',
            'group'
          )}
          aria-current={isActive ? 'true' : 'false'}
        >
          <div className="flex items-start gap-3 min-w-0">
            <div className={cn(
              'flex-1 min-w-0',
              isActive ? 'text-accent' : 'text-text'
            )}>
              <p className="font-medium truncate">{conversation.title || 'Nueva conversación'}</p>
              <p className="text-xs text-text-muted truncate mt-0.5 flex items-center gap-1">
                {conversation.workspace && (
                  <>
                    <FolderOpen className="h-3 w-3 flex-shrink-0" />
                    <span className="truncate">{folderName(conversation.workspace)}</span>
                    <span>·</span>
                  </>
                )}
                <span className="flex-shrink-0">{formatRelativeTime(conversation.updatedAt)}</span>
              </p>
            </div>
            <button
              onClick={(e) => { e.stopPropagation(); setShowMenu(!showMenu) }}
              className="p-1 rounded opacity-0 group-hover:opacity-100 transition-opacity hover:bg-border-input text-text-muted"
              aria-label="Más opciones"
            >
              <MoreVertical className="h-4 w-4" />
            </button>
          </div>
        </button>

        {showMenu && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setShowMenu(false)} />
            <div className="absolute right-0 top-full z-50 mt-1 w-40 bg-surface-elevated border border-border rounded-lg shadow-lg py-1 animate-in">
              <button
                onClick={() => { onArchive(); setShowMenu(false) }}
                className="w-full px-3 py-2 text-sm flex items-center gap-2 text-left hover:bg-accent/10 text-text"
              >
                {isArchived ? <Archive className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                {isArchived ? 'Desarchivar' : 'Archivar'}
              </button>
              <button
                onClick={() => { onDelete(); setShowMenu(false) }}
                className="w-full px-3 py-2 text-sm flex items-center gap-2 text-left hover:bg-danger/10 text-danger"
              >
                <Trash2 className="h-4 w-4" />
                Eliminar
              </button>
            </div>
          </>
        )}
      </div>
    </li>
  )
}

// Icons needed
const MoreVertical = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <circle cx="12" cy="12" r="1" />
    <circle cx="12" cy="5" r="1" />
    <circle cx="12" cy="19" r="1" />
  </svg>
)

const Trash2 = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
  </svg>
)