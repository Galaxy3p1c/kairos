import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type {
  Provider,
  Model,
  Conversation,
  Message,
  Settings,
  MCPSERVER,
  ToolApprovalRequest,
  IncompleteReason,
  Artifact,
  Attachment,
} from '../types'

/** Mensaje en cola (escrito mientras Kairos respondía). */
export interface PendingQuestion {
  requestId: string
  toolCallId: string
  conversationId: string
}

export interface QueuedMessage {
  /** null: empezará una conversación nueva. */
  conversationId: string | null
  content: string
  attachments: import('../types').Attachment[]
  mode?: import('../types').ConversationMode
  workspace?: string | null
}

interface AppState {
  // UI State
  sidebarOpen: boolean
  sidebarWidth: number
  currentView: AppView
  /** La última de las vistas de chat o código que se usó (para volver a ella). */
  lastMainView: 'chat' | 'code'
  /** Respuestas que llegaron incompletas, por id de mensaje. */
  incompleteById: Record<string, IncompleteReason>
  setIncomplete: (id: string, reason: IncompleteReason) => void
  /** Pestaña con la que se abre Configuración. */
  settingsTab: string
  activeConversationId: string | null
  quickWindowOpen: boolean

  // Providers & Models
  providers: Provider[]
  models: Model[]
  selectedProviderId: string | null
  selectedModelId: string | null

  // Conversations & Messages
  conversations: Conversation[]
  messages: Record<string, Message[]>
  isStreaming: boolean
  streamingMessageId: string | null
  /** Conversación que está generando la respuesta (solo puede haber una a la vez). */
  streamingConversationId: string | null
  /** Mensaje escrito mientras Kairos respondía: se envía solo al terminar. */
  queuedMessage: QueuedMessage | null
  /** Mensaje al que saltar al abrir la conversación (resultados de búsqueda). */
  jumpToMessageId: string | null
  setJumpToMessage: (id: string | null) => void
  /** Modo plan de Kairos Code: investiga y propone un plan antes de cambiar nada. */
  planMode: boolean
  /** Pensamiento extendido activado (solo se aplica en los modelos que lo admiten). */
  thinkingEnabled: boolean
  /** Proyecto del chat que se está creando ('new') o editando (su id). */
  editingProject: string | null
  setEditingProject: (id: string | null) => void
  setThinkingEnabled: (on: boolean) => void
  setPlanMode: (on: boolean) => void
  /** Respuestas generadas en modo plan (para ofrecer «Ejecutar plan»). */
  planMessageIds: string[]
  addPlanMessage: (id: string) => void
  setQueuedMessage: (message: QueuedMessage | null) => void
  /** Herramienta que espera el permiso del usuario. */
  toolApproval: ToolApprovalRequest | null
  /** Llamadas a herramientas que se están ejecutando ahora. */
  runningToolIds: string[]
  /** Mensaje del usuario que se está editando para reenviarlo. */
  editingMessageId: string | null
  /** Conversación que se está imprimiendo (vista de impresión / PDF). */
  printConversationId: string | null

  // MCP
  mcpServers: MCPSERVER[]

  // Artifacts & Attachments
  artifacts: Record<string, Artifact[]>
  attachments: Record<string, Attachment[]>

  // Settings
  settings: Settings

  // Actions
  setSidebarOpen: (open: boolean) => void
  toggleSidebar: () => void
  setSidebarWidth: (width: number) => void
  setCurrentView: (view: AppView) => void
  openSettings: (tab?: string) => void
  setActiveConversation: (id: string | null) => void
  /** Proyecto (carpeta) de Kairos Code en el que se está trabajando; se recuerda entre sesiones. */
  codeProject: string | null
  setCodeProject: (path: string | null) => void
  setQuickWindowOpen: (open: boolean) => void

  // Providers
  setProviders: (providers: Provider[]) => void
  addProvider: (provider: Provider) => void
  updateProvider: (id: string, updates: Partial<Provider>) => void
  removeProvider: (id: string) => void
  setSelectedProvider: (id: string | null) => void
  setModels: (models: Model[]) => void
  setSelectedModel: (id: string | null) => void

  // Conversations
  setConversations: (conversations: Conversation[]) => void
  addConversation: (conversation: Conversation) => void
  updateConversation: (id: string, updates: Partial<Conversation>) => void
  removeConversation: (id: string) => void
  archiveConversation: (id: string) => void

  // Messages
  setMessages: (conversationId: string, messages: Message[]) => void
  addMessage: (conversationId: string, message: Message) => void
  updateMessage: (conversationId: string, messageId: string, updates: Partial<Message>) => void
  removeMessage: (conversationId: string, messageId: string) => void
  setStreaming: (streaming: boolean, messageId?: string, conversationId?: string) => void
  setToolApproval: (request: ToolApprovalRequest | null) => void
  /** Pregunta del modelo esperando respuesta (ask_user). */
  pendingQuestion: PendingQuestion | null
  setPendingQuestion: (q: PendingQuestion | null) => void
  setToolRunning: (toolCallId: string, running: boolean) => void
  setEditingMessage: (id: string | null) => void
  setPrintConversation: (id: string | null) => void

  // MCP
  setMCPServers: (servers: MCPSERVER[]) => void
  addMCPServer: (server: MCPSERVER) => void
  updateMCPServer: (id: string, updates: Partial<MCPSERVER>) => void
  removeMCPServer: (id: string) => void

  // Artifacts
  addArtifact: (artifact: Artifact) => void
  updateArtifact: (id: string, updates: Partial<Artifact>) => void
  removeArtifact: (conversationId: string, artifactId: string) => void

  // Attachments
  addAttachment: (messageId: string, attachment: Attachment) => void
  removeAttachment: (messageId: string, attachmentId: string) => void

  // Settings
  setSettings: (settings: Settings) => void
  updateSettings: (updates: Partial<Settings>) => void

  // Reset
  reset: () => void
}

const defaultSettings: Settings = {
  theme: 'dark',
  accentColor: '#00d4aa',
  language: 'es',
  autoUpdate: true,
  startMinimized: false,
  showLineNumbers: true,
  wordWrap: true,
  fontSize: 15,
  compactMode: false,
  toolPermission: 'ask',
  webTools: true,
  fileTools: true,
  commandTools: true,
  toolFolders: [],
  monthlyTokenLimit: 0,
  disabledSkills: [],
  userName: '',
  userAvatar: '',
  userColor: '#00d4aa',
  userAbout: '',
  userInstructions: '',
  chatWidth: 'normal',
  promptTemplates: [],
  notifyOnDone: true,
  autoCompact: true,
  responseStyle: 'normal',
  contextLimit: 200000,
  autocompactPercent: 88,
  autocompactTokens: 175000,
  savingMode: false,
  modelPrices: {},
}

export type AppView = 'chat' | 'code' | 'connectors' | 'skills' | 'settings' | 'onboarding'

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      // UI State
      sidebarOpen: true,
      sidebarWidth: 280,
      currentView: 'chat',
      lastMainView: 'chat',
      incompleteById: {},
      setIncomplete: (id, reason) =>
        set((s) => ({ incompleteById: Object.fromEntries([...Object.entries(s.incompleteById).slice(-49), [id, reason]]) })),
      settingsTab: 'general',
      activeConversationId: null,
      quickWindowOpen: false,

      // Providers & Models
      providers: [],
      models: [],
      selectedProviderId: null,
      selectedModelId: null,

      // Conversations & Messages
      conversations: [],
      messages: {},
      isStreaming: false,
      streamingMessageId: null,
      streamingConversationId: null,
      queuedMessage: null,
      jumpToMessageId: null,
      setJumpToMessage: (id) => set({ jumpToMessageId: id }),
      planMode: false,
      thinkingEnabled: false,
      editingProject: null,
      setEditingProject: (id) => set({ editingProject: id }),
      setThinkingEnabled: (on) => set({ thinkingEnabled: on }),
      setPlanMode: (on) => set({ planMode: on }),
      planMessageIds: [],
      addPlanMessage: (id) => set((s) => ({ planMessageIds: [...s.planMessageIds.slice(-49), id] })),
      setQueuedMessage: (message) => set({ queuedMessage: message }),
      toolApproval: null,
      pendingQuestion: null,
      setPendingQuestion: (q) => set({ pendingQuestion: q }),
      runningToolIds: [],
      editingMessageId: null,
      printConversationId: null,

      // MCP
      mcpServers: [],

      // Artifacts & Attachments
      artifacts: {},
      attachments: {},

      // Settings
      settings: defaultSettings,

      // Actions
      setSidebarOpen: (open) => set({ sidebarOpen: open }),
      toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
      setSidebarWidth: (width) => set({ sidebarWidth: width }),
      setCurrentView: (view) =>
        set(view === 'chat' || view === 'code' ? { currentView: view, lastMainView: view } : { currentView: view }),
      openSettings: (tab = 'general') => set({ currentView: 'settings', settingsTab: tab }),
      setActiveConversation: (id) => {
        // Abrir una sesión de código hace de su carpeta el proyecto actual.
        const conv = id ? get().conversations.find((c) => c.id === id) : undefined
        // Abrir una conversación deja siempre la vista de su modo.
        const view = conv ? (conv.mode === 'code' ? 'code' : 'chat') : null
        set({
          activeConversationId: id,
          ...(view ? { currentView: view, lastMainView: view } : {}),
          ...(conv?.mode === 'code' && conv.workspace ? { codeProject: conv.workspace } : {}),
        })
      },
      codeProject: null,
      setCodeProject: (path) => set({ codeProject: path }),
      setQuickWindowOpen: (open) => set({ quickWindowOpen: open }),

      // Providers
      setProviders: (providers) => set({ providers }),
      addProvider: (provider) => set((state) => ({ providers: [...state.providers, provider] })),
      updateProvider: (id, updates) =>
        set((state) => ({
          providers: state.providers.map((p) => (p.id === id ? { ...p, ...updates } : p)),
        })),
      removeProvider: (id) =>
        set((state) => ({
          providers: state.providers.filter((p) => p.id !== id),
          selectedProviderId: state.selectedProviderId === id ? null : state.selectedProviderId,
        })),
      setSelectedProvider: (id) => set({ selectedProviderId: id }),
      setModels: (models) => set({ models }),
      setSelectedModel: (id) => set({ selectedModelId: id }),

      // Conversations
      setConversations: (conversations) => set({ conversations }),
      addConversation: (conversation) =>
        set((state) => ({ conversations: [conversation, ...state.conversations] })),
      updateConversation: (id, updates) =>
        set((state) => ({
          conversations: state.conversations.map((c) =>
            c.id === id ? { ...c, ...updates, updatedAt: Date.now() } : c
          ),
        })),
      removeConversation: (id) =>
        set((state) => ({
          conversations: state.conversations.filter((c) => c.id !== id),
          messages: Object.fromEntries(
            Object.entries(state.messages).filter(([key]) => key !== id)
          ),
          artifacts: Object.fromEntries(
            Object.entries(state.artifacts).filter(([key]) => key !== id)
          ),
          activeConversationId: state.activeConversationId === id ? null : state.activeConversationId,
        })),
      archiveConversation: (id) =>
        set((state) => ({
          conversations: state.conversations.map((c) =>
            c.id === id ? { ...c, archivedAt: Date.now() } : c
          ),
        })),

      // Messages
      setMessages: (conversationId, messages) =>
        set((state) => ({
          messages: { ...state.messages, [conversationId]: messages },
        })),
      addMessage: (conversationId, message) =>
        set((state) => ({
          messages: {
            ...state.messages,
            [conversationId]: [...(state.messages[conversationId] || []), message],
          },
        })),
      updateMessage: (conversationId, messageId, updates) =>
        set((state) => ({
          messages: {
            ...state.messages,
            [conversationId]: (state.messages[conversationId] || []).map((m) =>
              m.id === messageId ? { ...m, ...updates } : m
            ),
          },
        })),
      removeMessage: (conversationId, messageId) =>
        set((state) => ({
          messages: {
            ...state.messages,
            [conversationId]: (state.messages[conversationId] || []).filter((m) => m.id !== messageId),
          },
        })),
      setStreaming: (streaming, messageId, conversationId) =>
        set((state) => streaming
          ? {
              isStreaming: true,
              streamingMessageId: messageId || null,
              streamingConversationId: conversationId ?? state.streamingConversationId,
            }
          : { isStreaming: false, streamingMessageId: null, streamingConversationId: null, toolApproval: null, pendingQuestion: null, runningToolIds: [] }),
      setToolApproval: (request) => set({ toolApproval: request }),
      setEditingMessage: (id) => set({ editingMessageId: id }),
      setPrintConversation: (id) => set({ printConversationId: id }),
      setToolRunning: (toolCallId, running) =>
        set((state) => ({
          runningToolIds: running
            ? [...state.runningToolIds, toolCallId]
            : state.runningToolIds.filter((id) => id !== toolCallId),
        })),

      // MCP
      setMCPServers: (servers) => set({ mcpServers: servers }),
      addMCPServer: (server) => set((state) => ({ mcpServers: [...state.mcpServers, server] })),
      updateMCPServer: (id, updates) =>
        set((state) => ({
          mcpServers: state.mcpServers.map((s) => (s.id === id ? { ...s, ...updates } : s)),
        })),
      removeMCPServer: (id) =>
        set((state) => ({ mcpServers: state.mcpServers.filter((s) => s.id !== id) })),

      // Artifacts
      addArtifact: (artifact) =>
        set((state) => ({
          artifacts: {
            ...state.artifacts,
            [artifact.conversationId]: [...(state.artifacts[artifact.conversationId] || []), artifact],
          },
        })),
      updateArtifact: (id, updates) =>
        set((state) => ({
          artifacts: Object.fromEntries(
            Object.entries(state.artifacts).map(([convId, artifacts]) => [
              convId,
              artifacts.map((a) => (a.id === id ? { ...a, ...updates } : a)),
            ])
          ),
        })),
      removeArtifact: (conversationId, artifactId) =>
        set((state) => ({
          artifacts: {
            ...state.artifacts,
            [conversationId]: (state.artifacts[conversationId] || []).filter((a) => a.id !== artifactId),
          },
        })),

      // Attachments
      addAttachment: (messageId, attachment) =>
        set((state) => ({
          attachments: {
            ...state.attachments,
            [messageId]: [...(state.attachments[messageId] || []), attachment],
          },
        })),
      removeAttachment: (messageId, attachmentId) =>
        set((state) => ({
          attachments: {
            ...state.attachments,
            [messageId]: (state.attachments[messageId] || []).filter((a) => a.id !== attachmentId),
          },
        })),

      // Settings
      setSettings: (settings) => set({ settings }),
      updateSettings: (updates) =>
        set((state) => ({ settings: { ...state.settings, ...updates } })),

      // Reset
      reset: () => set({
        sidebarOpen: true,
        sidebarWidth: 280,
        currentView: 'chat',
        activeConversationId: null,
        quickWindowOpen: false,
        providers: [],
        models: [],
        selectedProviderId: null,
        selectedModelId: null,
        conversations: [],
        messages: {},
        isStreaming: false,
        streamingMessageId: null,
        streamingConversationId: null,
        toolApproval: null,
        runningToolIds: [],
        mcpServers: [],
        artifacts: {},
        attachments: {},
        settings: defaultSettings,
      }),
    }),
    {
      name: 'nexus-app-storage',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        sidebarOpen: state.sidebarOpen,
        sidebarWidth: state.sidebarWidth,
        selectedProviderId: state.selectedProviderId,
        selectedModelId: state.selectedModelId,
        codeProject: state.codeProject,
        settings: state.settings,
        planMode: state.planMode,
        thinkingEnabled: state.thinkingEnabled,
        planMessageIds: state.planMessageIds,
        incompleteById: state.incompleteById,
      }),
      // Los ajustes guardados de versiones anteriores no traen los campos nuevos.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<AppState>
        return { ...current, ...p, settings: { ...current.settings, ...(p.settings ?? {}) } }
      },
    }
  )
)