import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type {
  Provider,
  NewProvider,
  ProviderUpdate,
  Model,
  Conversation,
  CreateConversation,
  ConversationWithMessages,
  Message,
  SendMessage,
  TestConnectionResult,
  MCPSERVER,
  MCPServerInput,
  Settings,
  SettingsUpdate,
} from '../types'

/** Wrapper tipado para comandos Tauri */

// Provider commands
export interface SearchHit {
  conversationId: string
  messageId: string
  title: string
  mode: 'chat' | 'code'
  role: 'user' | 'assistant'
  /** Fragmento con las coincidencias entre «⟦» y «⟧». */
  snippet: string
  createdAt: number
}

/** Busca dentro de todos los mensajes. */
export async function searchMessages(query: string): Promise<SearchHit[]> {
  return invoke('search_messages', { query })
}

/** Dictado: transcribe un WAV (base64) con un proveedor que entienda audio. */
export async function transcribeAudio(audio: string, language: string, preferred?: string): Promise<string> {
  return invoke('transcribe_audio', { audio, language, preferred: preferred ?? null })
}

export async function listProviders(): Promise<Provider[]> {
  return invoke('list_providers')
}

export async function addProvider(provider: NewProvider): Promise<Provider> {
  return invoke('add_provider', { provider })
}

export async function updateProvider(id: string, updates: ProviderUpdate): Promise<Provider> {
  return invoke('update_provider', { id, updates })
}

export async function deleteProvider(id: string): Promise<void> {
  return invoke('delete_provider', { id })
}

export async function testProviderConnection(id: string): Promise<TestConnectionResult> {
  return invoke('test_provider_connection', { id })
}

/** Prueba una configuración sin guardarla y devuelve sus modelos. */
export async function previewModels(provider: NewProvider): Promise<TestConnectionResult> {
  return invoke('preview_models', { provider })
}

export async function fetchModels(providerId: string): Promise<Model[]> {
  return invoke('fetch_models', { providerId })
}

export async function storeApiKey(providerId: string, key: string): Promise<void> {
  return invoke('store_api_key', { providerId, key })
}

/** true si el proveedor tiene una API key guardada. */
export async function getApiKey(providerId: string): Promise<boolean> {
  return invoke('get_api_key', { providerId })
}

export async function deleteApiKey(providerId: string): Promise<void> {
  return invoke('delete_api_key', { providerId })
}

// Conversation commands
export async function createConversation(data: CreateConversation): Promise<Conversation> {
  return invoke('create_conversation', { data })
}

export async function setConversationWorkspace(id: string, workspace: string | null): Promise<void> {
  return invoke('set_conversation_workspace', { id, workspace })
}

export async function listConversations(): Promise<Conversation[]> {
  return invoke('list_conversations')
}

export async function getConversation(id: string): Promise<ConversationWithMessages> {
  return invoke('get_conversation', { id })
}

export async function updateConversationTitle(id: string, title: string): Promise<void> {
  return invoke('update_conversation_title', { id, title })
}

export async function archiveConversation(id: string): Promise<void> {
  return invoke('archive_conversation', { id })
}

export async function deleteConversation(id: string): Promise<void> {
  return invoke('delete_conversation', { id })
}

// Message commands
export async function sendMessage(conversationId: string, message: SendMessage): Promise<Message> {
  return invoke('send_message', { conversationId, message })
}

/** Eventos emitidos por el backend en `stream-{conversationId}`. */
export type StreamEvent =
  | { type: 'user'; message: Message }
  | { type: 'content'; content: string }
  | { type: 'thinking'; content: string }
  | { type: 'toolInput'; name: string; chars: number; path: string | null }
  | { type: 'step'; message: Message }
  | { type: 'toolStart'; toolCallId: string }
  | {
      type: 'toolApproval'
      requestId: string
      toolCallId: string
      name: string
      label: string
      input: Record<string, unknown>
      dangerous: boolean
    }
  | { type: 'question'; requestId: string; toolCallId: string }
  | { type: 'tool'; message: Message }
  | { type: 'compacting' }
  | { type: 'compacted'; message: Message }
  | { type: 'done'; message: Message; incomplete?: import('../types').IncompleteReason | null }
  | { type: 'error'; error: string }

/**
 * Envía un mensaje y recibe la respuesta por trozos.
 * Se resuelve cuando la respuesta termina (bien o con error).
 */
export async function streamMessage(
  conversationId: string,
  message: SendMessage,
  handlers: {
    onUser?: (message: Message) => void
    onChunk: (chunk: string) => void
    onThinking?: (chunk: string) => void
    onStep?: (message: Message) => void
    onToolInput?: (input: Extract<StreamEvent, { type: 'toolInput' }>) => void
    onToolStart?: (toolCallId: string) => void
    onToolApproval?: (request: Extract<StreamEvent, { type: 'toolApproval' }>) => void
    onTool?: (message: Message) => void
    onQuestion?: (requestId: string, toolCallId: string) => void
    onCompacting?: () => void
    onCompacted?: (message: Message) => void
    onDone: (message: Message, incomplete?: import('../types').IncompleteReason | null) => void
    onError: (error: string) => void
  }
): Promise<void> {
  let finished = false
  const unlisten = await listen<StreamEvent>(`stream-${conversationId}`, (event) => {
    const ev = event.payload
    if (finished) return
    if (ev.type === 'user') handlers.onUser?.(ev.message)
    else if (ev.type === 'content') handlers.onChunk(ev.content)
    else if (ev.type === 'thinking') handlers.onThinking?.(ev.content)
    else if (ev.type === 'toolInput') handlers.onToolInput?.(ev)
    else if (ev.type === 'step') handlers.onStep?.(ev.message)
    else if (ev.type === 'toolStart') handlers.onToolStart?.(ev.toolCallId)
    else if (ev.type === 'toolApproval') handlers.onToolApproval?.(ev)
    else if (ev.type === 'tool') handlers.onTool?.(ev.message)
    else if (ev.type === 'question') handlers.onQuestion?.(ev.requestId, ev.toolCallId)
    else if (ev.type === 'compacting') handlers.onCompacting?.()
    else if (ev.type === 'compacted') handlers.onCompacted?.(ev.message)
    else if (ev.type === 'done') { finished = true; handlers.onDone(ev.message, ev.incomplete) }
    else if (ev.type === 'error') { finished = true; handlers.onError(ev.error) }
  })

  try {
    await invoke('stream_message', { conversationId, message })
  } catch (error) {
    if (!finished) {
      finished = true
      handlers.onError(typeof error === 'string' ? error : error instanceof Error ? error.message : 'Error desconocido')
    }
  } finally {
    unlisten()
  }
}

/** /compact: resume la conversación para seguir con menos contexto. */
export async function compactConversation(conversationId: string, instructions?: string): Promise<Message> {
  return invoke('compact_conversation', { conversationId, instructions: instructions || null })
}

export async function conversationContext(conversationId: string): Promise<import('../types').ContextInfo> {
  return invoke('conversation_context', { conversationId })
}

/** /memory: abre KAIROS.md (o CLAUDE.md) del proyecto; lo crea si no existe. */
export async function openProjectMemory(conversationId: string): Promise<string> {
  return invoke('open_project_memory', { conversationId })
}

/** Respuesta del usuario a una pregunta del modelo (ask_user). */
export async function answerQuestion(requestId: string, answer: string): Promise<void> {
  return invoke('answer_question', { requestId, answer })
}

export async function respondToolApproval(requestId: string, approved: boolean): Promise<void> {
  return invoke('respond_tool_approval', { requestId, approved })
}

export async function setConversationPinned(id: string, pinned: boolean): Promise<void> {
  return invoke('set_conversation_pinned', { id, pinned })
}

export async function listWorkspaceFiles(conversationId: string): Promise<string[]> {
  return invoke('list_workspace_files', { conversationId })
}

export async function readWorkspaceFile(conversationId: string, path: string): Promise<string> {
  return invoke('read_workspace_file', { conversationId, path })
}

/** Guarda texto en un archivo elegido por el usuario. Devuelve la ruta o null si cancela. */
export async function exportFile(defaultName: string, content: string, extension: string): Promise<string | null> {
  return invoke('export_file', { defaultName, content, extension })
}

export async function printWindow(): Promise<void> {
  return invoke('print_window')
}

export async function hideQuickWindow(): Promise<void> {
  return invoke('hide_quick_window')
}

export async function quickSubmit(text: string): Promise<void> {
  return invoke('quick_submit', { text })
}

export async function setConversationModel(id: string, providerId: string, modelId: string): Promise<void> {
  return invoke('set_conversation_model', { id, providerId, modelId })
}

export async function revertFileChange(messageId: string, toolCallId: string): Promise<Message> {
  return invoke('revert_file_change', { messageId, toolCallId })
}

export async function cancelStream(conversationId: string): Promise<void> {
  return invoke('cancel_stream', { conversationId })
}

// Uso y límites
export async function getUsage(conversationId?: string | null): Promise<import('../types').UsageReport> {
  return invoke('get_usage', { conversationId: conversationId ?? null })
}

export async function getProviderCredits(providerId: string): Promise<import('../types').Credits | null> {
  return invoke('get_provider_credits', { providerId })
}

// Skills
export async function listSkills(workspace?: string | null): Promise<import('../types').Skill[]> {
  return invoke('list_skills', { workspace: workspace ?? null })
}

export async function readSkill(path: string): Promise<string> {
  return invoke('read_skill', { path })
}

export async function installSkill(source: string): Promise<import('../types').Skill> {
  return invoke('install_skill', { source })
}

export async function deleteSkill(path: string): Promise<void> {
  return invoke('delete_skill', { path })
}

export async function skillsFolder(): Promise<string> {
  return invoke('skills_folder')
}

// MCP commands
export async function listMCPServers(): Promise<MCPSERVER[]> {
  return invoke('list_mcp_servers')
}

export async function addMCPServer(server: MCPServerInput): Promise<MCPSERVER> {
  return invoke('add_mcp_server', { server })
}

export async function updateMCPServer(id: string, server: MCPServerInput): Promise<MCPSERVER> {
  return invoke('update_mcp_server', { id, server })
}

export async function deleteMCPServer(id: string): Promise<void> {
  return invoke('delete_mcp_server', { id })
}

export async function startMCPServer(id: string): Promise<MCPSERVER> {
  return invoke('start_mcp_server', { id })
}

export async function stopMCPServer(id: string): Promise<MCPSERVER> {
  return invoke('stop_mcp_server', { id })
}

// Settings commands
export async function getSettings(): Promise<Settings> {
  return invoke('get_settings')
}

export async function updateSettings(settings: SettingsUpdate): Promise<Settings> {
  return invoke('update_settings', { updates: settings })
}

// Global hotkey
export async function registerGlobalHotkey(action: string): Promise<void> {
  return invoke('register_global_hotkey', { action })
}

export async function unregisterGlobalHotkey(action: string): Promise<void> {
  return invoke('unregister_global_hotkey', { action })
}

// App info
export async function getAppVersion(): Promise<string> {
  return invoke('get_app_version')
}

export async function checkForUpdates(): Promise<{ available: boolean; version?: string | null; notes?: string | null }> {
  return invoke('check_for_updates')
}

export async function installUpdate(): Promise<void> {
  return invoke('install_update')
}

// Window controls
export async function minimizeWindow(): Promise<void> {
  return invoke('minimize_window')
}

export async function maximizeWindow(): Promise<void> {
  return invoke('maximize_window')
}

export async function closeWindow(): Promise<void> {
  return invoke('close_window')
}

export async function showWindow(): Promise<void> {
  return invoke('show_window')
}

export async function hideWindow(): Promise<void> {
  return invoke('hide_window')
}

export async function isWindowMaximized(): Promise<boolean> {
  return invoke('is_window_maximized')
}

// System
export async function openExternal(url: string): Promise<void> {
  return invoke('open_external', { url })
}

export async function showItemInFolder(path: string): Promise<void> {
  return invoke('show_item_in_folder', { path })
}

// Clipboard
export async function writeText(text: string): Promise<void> {
  return invoke('write_text', { text })
}

export async function readText(): Promise<string> {
  return invoke('read_text')
}

// Notifications
export async function sendNotification(title: string, body: string): Promise<void> {
  return invoke('send_notification', { title, body })
}
// Proyectos del chat
export interface ProjectInput {
  name: string
  description?: string | null
  instructions?: string | null
}

export async function listProjects(): Promise<import('../types').Project[]> {
  return invoke('list_projects')
}

export async function createProject(data: ProjectInput): Promise<string> {
  return invoke('create_project', { data })
}

export async function updateProject(id: string, data: ProjectInput): Promise<void> {
  return invoke('update_project', { id, data })
}

export async function deleteProject(id: string): Promise<void> {
  return invoke('delete_project', { id })
}

export async function listProjectFiles(projectId: string): Promise<import('../types').ProjectFile[]> {
  return invoke('list_project_files', { projectId })
}

export async function addProjectFile(projectId: string, name: string, mimeType: string, data: string): Promise<void> {
  return invoke('add_project_file', { projectId, name, mimeType, data })
}

export async function deleteProjectFile(id: string): Promise<void> {
  return invoke('delete_project_file', { id })
}

export async function setConversationProject(conversationId: string, projectId: string | null): Promise<void> {
  return invoke('set_conversation_project', { conversationId, projectId })
}

/** Instrucciones del KAIROS.md (o CLAUDE.md…) de una carpeta. */
export async function readFolderMemory(folder: string): Promise<string | null> {
  return invoke('read_folder_memory', { folder })
}
