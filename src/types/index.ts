/** Tipos principales de la aplicación */

export type ProviderType =
  | 'anthropic'
  | 'openai'
  | 'google'
  | 'openrouter'
  | 'ollama'
  | 'custom'

export interface Provider {
  id: string
  name: string
  type: ProviderType
  baseUrl?: string
  defaultModelId?: string
  enabled: boolean
  configJson?: string
  createdAt: number
  updatedAt: number
}

export interface NewProvider {
  name: string
  type: ProviderType
  apiKey?: string
  baseUrl?: string
  defaultModelId?: string
  configJson?: string
}

export interface ProviderUpdate {
  name?: string
  apiKey?: string
  baseUrl?: string
  defaultModelId?: string
  enabled?: boolean
  configJson?: string
}

export interface Model {
  id: string
  providerId: string
  name: string
  displayName?: string
  contextWindow?: number
  maxOutput?: number
  capabilities: ModelCapability[]
  enabled: boolean
}

export type ModelCapability =
  | 'tools'
  | 'vision'
  | 'json_mode'
  | 'streaming'
  | 'system_prompt'
  | 'parallel_tools'
  | 'reasoning'

/** Motivo por el que una respuesta quedó a medias. */
export type IncompleteReason = 'length' | 'empty' | 'cut'

export interface ModelPricing {
  inputPerMillion: number
  outputPerMillion: number
  currency: string
}

export interface Conversation {
  id: string
  title?: string
  providerId: string
  modelId: string
  systemPrompt?: string
  /** 'chat' o 'code' (Kairos Code). */
  mode?: ConversationMode
  /** Carpeta del proyecto. */
  workspace?: string | null
  /** Fijada arriba de la lista. */
  pinned?: boolean
  /** Proyecto del chat al que pertenece. */
  projectId?: string | null
  archivedAt?: number
  createdAt: number
  updatedAt: number
}

export type ConversationMode = 'chat' | 'code'

export interface ConversationWithMessages extends Conversation {
  messages: Message[]
}

export interface CreateConversation {
  providerId: string
  modelId: string
  systemPrompt?: string
  title?: string
  mode?: ConversationMode
  workspace?: string | null
  projectId?: string | null
}

/** Proyecto del chat: agrupa conversaciones con instrucciones y archivos comunes. */
export interface Project {
  id: string
  name: string
  description?: string | null
  instructions?: string | null
  fileCount: number
  conversationCount: number
  createdAt: number
  updatedAt: number
}

export interface ProjectFile {
  id: string
  projectId: string
  name: string
  mimeType: string
  size: number
  createdAt: number
}

export type MessageRole = 'user' | 'assistant' | 'system' | 'tool' | 'summary'

export interface Message {
  id: string
  conversationId: string
  role: MessageRole
  content: string
  toolCalls?: ToolCall[]
  toolResults?: ToolResult[]
  tokens?: TokenUsage
  /** Adjuntos enviados con el mensaje (data en base64, sin prefijo). */
  attachments?: StoredAttachment[]
  /** Razonamiento del modelo (pensamiento extendido). */
  thinking?: MessageThinking
  createdAt: number
}

export interface MessageThinking {
  blocks: { text: string }[]
  /** Milisegundos que pasó pensando (0 si aún no ha terminado o no se midió). */
  ms: number
}

export interface StoredAttachment {
  name: string
  mimeType: string
  data: string
}

export interface ToolCall {
  id: string
  name: string
  input: Record<string, unknown>
}

export interface FileChange {
  path: string
  /** null si el archivo no existía. */
  before: string | null
  after: string
  reverted?: boolean
}

export interface ToolResult {
  toolCallId: string
  name: string
  content: string
  isError?: boolean
  /** Cambio de archivo (write_file / edit_file): diff y deshacer. */
  change?: FileChange | null
  /** Solo en el cliente: mensaje «tool» que contiene este resultado. */
  messageId?: string
}

export interface TokenUsage {
  input: number
  output: number
  total: number
  /** Tokens de entrada leídos de la caché de prompts (Anthropic). */
  cacheRead?: number
  cacheWrite?: number
  /** De `input`: instrucciones y herramientas (estimado). */
  fixed?: number
  /** Coste en USD de la respuesta. */
  cost?: number
}

/** Precio de un modelo en USD por millón de tokens. */
export interface ModelPrice {
  input: number
  output: number
  cacheRead?: number | null
  cacheWrite?: number | null
}

export interface SendMessage {
  content: string
  attachments?: Attachment[]
  /** Editar y reenviar / regenerar: borra este mensaje y los posteriores antes de enviar. */
  replaceFrom?: string
  /** Modo plan (Kairos Code): investigar y proponer sin cambiar nada. */
  plan?: boolean
  /** Pensamiento extendido. */
  thinking?: boolean
}

export interface PromptTemplate {
  name: string
  text: string
}

export type ChatWidth = 'narrow' | 'normal' | 'wide'

export interface Attachment {
  id: string
  name: string
  mimeType: string
  size: number
  data: string // base64
  preview?: string
}

export interface Artifact {
  id: string
  conversationId: string
  messageId: string
  type: ArtifactType
  title: string
  content: string
  language?: string
  version: number
  createdAt: number
}

export type ArtifactType = 'code' | 'markdown' | 'html' | 'svg' | 'mermaid'

export interface MCPSERVER {
  id: string
  name: string
  transport: 'stdio' | 'http'
  command?: string | null
  args: string[]
  env: Record<string, string>
  url?: string | null
  headers: Record<string, string>
  enabled: boolean
  status: MCPServerStatus
  error?: string | null
  tools: MCPTool[]
}

export type MCPServerInput = Pick<MCPSERVER, 'name' | 'transport' | 'command' | 'args' | 'env' | 'url' | 'headers' | 'enabled'>

export type MCPServerStatus = 'stopped' | 'running' | 'error'

export interface MCPTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  readOnly: boolean
}

export type ToolPermissionMode = 'ask' | 'dangerous' | 'never'

/** Petición de permiso para usar una herramienta. */
export interface ToolApprovalRequest {
  requestId: string
  conversationId: string
  toolCallId: string
  name: string
  label: string
  input: Record<string, unknown>
  dangerous: boolean
}

export interface MCPCapability {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export interface Settings {
  theme: 'dark' | 'light' | 'system'
  accentColor: string
  language: string
  autoUpdate: boolean
  startMinimized: boolean
  showLineNumbers: boolean
  wordWrap: boolean
  fontSize: number
  compactMode: boolean
  toolPermission: ToolPermissionMode
  webTools: boolean
  fileTools: boolean
  commandTools: boolean
  toolFolders: string[]
  monthlyTokenLimit: number
  disabledSkills: string[]
  userName: string
  userAvatar: string
  userColor: string
  userAbout: string
  userInstructions: string
  chatWidth: ChatWidth
  promptTemplates: PromptTemplate[]
  notifyOnDone: boolean
  autoCompact: boolean
  responseStyle: ResponseStyle
  /** Tope de contexto en tokens (0 = todo el del modelo). */
  contextLimit: number
  /** Porcentaje del contexto al que se compacta solo (si no hay tope en tokens). */
  autocompactPercent: number
  /** Tokens a partir de los cuales se compacta (0 = usar el porcentaje). */
  autocompactTokens: number
  /** Modo ahorro: gastar los mínimos tokens posibles. */
  savingMode: boolean
  /** Precios propios por modelo (USD por millón). */
  modelPrices: Record<string, ModelPrice>
}

export type ResponseStyle = 'normal' | 'conciso' | 'explicativo' | 'formal'

export interface ContextInfo {
  used: number
  window: number
  model: string
  autoCompact: boolean
  autocompactAt: number
  limit: number
  modelWindow: number
  /** Parte de `used`: instrucciones y herramientas (estimado) y conversación. */
  fixed: number
  messages: number
  memoryFile?: string | null
  /** Tokens a los que se compacta sola. */
  threshold: number
  /** `used` es una estimación (sin medida del proveedor). */
  estimated: boolean
  savingMode: boolean
}

export interface SettingsUpdate {
  theme?: 'dark' | 'light' | 'system'
  accentColor?: string
  language?: string
  autoUpdate?: boolean
  startMinimized?: boolean
  showLineNumbers?: boolean
  wordWrap?: boolean
  fontSize?: number
  compactMode?: boolean
  toolPermission?: ToolPermissionMode
  webTools?: boolean
  fileTools?: boolean
  commandTools?: boolean
  toolFolders?: string[]
  monthlyTokenLimit?: number
  disabledSkills?: string[]
  userName?: string
  userAvatar?: string
  userColor?: string
  userAbout?: string
  userInstructions?: string
  chatWidth?: ChatWidth
  promptTemplates?: PromptTemplate[]
  notifyOnDone?: boolean
  autoCompact?: boolean
  responseStyle?: ResponseStyle
  contextLimit?: number
  autocompactPercent?: number
  autocompactTokens?: number
  savingMode?: boolean
  modelPrices?: Record<string, ModelPrice>
}

export interface TestConnectionResult {
  success: boolean
  message: string
  models?: Model[]
  latency?: number
}

export interface StreamChunk {
  type: 'content' | 'tool_call' | 'tool_result' | 'done' | 'error'
  content?: string
  toolCall?: ToolCall
  toolResult?: ToolResult
  error?: string
  tokens?: TokenUsage
}

export interface ProviderConfig {
  type: ProviderType
  name: string
  defaultBaseUrl?: string
  requiresApiKey: boolean
  supportsModels: boolean
  modelsEndpoint?: string
  defaultModels?: string[]
  headers?: Record<string, string>
}

export const PROVIDER_CONFIGS: Record<ProviderType, ProviderConfig> = {
  anthropic: {
    type: 'anthropic',
    name: 'Anthropic',
    defaultBaseUrl: 'https://api.anthropic.com',
    requiresApiKey: true,
    supportsModels: true,
    modelsEndpoint: '/v1/models',
    defaultModels: ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'],
    headers: {
      'anthropic-version': '2023-06-01',
    },
  },
  openai: {
    type: 'openai',
    name: 'OpenAI',
    defaultBaseUrl: 'https://api.openai.com/v1',
    requiresApiKey: true,
    supportsModels: true,
    modelsEndpoint: '/models',
    defaultModels: ['gpt-4o', 'gpt-4o-mini', 'gpt-4-turbo', 'gpt-3.5-turbo'],
  },
  google: {
    type: 'google',
    name: 'Google (Gemini)',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    requiresApiKey: true,
    supportsModels: true,
    modelsEndpoint: '/models',
    defaultModels: ['gemini-1.5-pro', 'gemini-1.5-flash', 'gemini-1.0-pro'],
  },
  openrouter: {
    type: 'openrouter',
    name: 'OpenRouter',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    requiresApiKey: true,
    supportsModels: true,
    modelsEndpoint: '/models',
    defaultModels: ['anthropic/claude-3.5-sonnet', 'openai/gpt-4o', 'google/gemini-pro-1.5'],
  },
  ollama: {
    type: 'ollama',
    name: 'Ollama (Local)',
    defaultBaseUrl: 'http://localhost:11434',
    requiresApiKey: false,
    supportsModels: true,
    modelsEndpoint: '/api/tags',
    defaultModels: ['llama3.1', 'llama3.1:70b', 'codellama', 'mistral', 'gemma2'],
  },
  custom: {
    type: 'custom',
    name: 'Personalizado (OpenAI-compatible)',
    defaultBaseUrl: '',
    requiresApiKey: false,
    supportsModels: true,
    modelsEndpoint: '/models',
    defaultModels: [],
  },
}
// ---------- Uso y límites ----------

export interface Limit {
  limit?: number | null
  remaining?: number | null
  /** ISO 8601 o duración relativa («6m0s»). */
  reset?: string | null
}

export interface RateLimits {
  requests?: Limit | null
  tokens?: Limit | null
  inputTokens?: Limit | null
  outputTokens?: Limit | null
  capturedAt: number
}

export interface ProviderUsage {
  providerId: string
  providerName: string
  providerType: string
  rateLimits?: RateLimits | null
  tokensToday: number
  tokensMonth: number
  costToday: number
  costMonth: number
}

export interface ConversationUsage {
  contextTokens: number
  totalTokens: number
  cost: number
  lastCost?: number | null
  model: string
  price?: ModelPrice | null
  customPrice: boolean
  cacheRead: number
}

export interface UsageReport {
  providers: ProviderUsage[]
  monthlyLimit: number
  tokensMonth: number
  monthlyRemaining?: number | null
  costToday: number
  costMonth: number
  /** Hay respuestas de modelos sin precio conocido. */
  unpriced: boolean
  conversation?: ConversationUsage | null
  monthStart: number
  savingMode: boolean
}

export interface Credits {
  limit?: number | null
  remaining?: number | null
  used?: number | null
  currency: string
}

// ---------- Skills ----------

export interface Skill {
  name: string
  description: string
  /** Carpeta de la skill. */
  path: string
  /** 'kairos' (carpeta de la app), 'claude' (~/.claude/skills) o 'project' (.claude/skills del proyecto). */
  source: 'kairos' | 'claude' | 'project'
  enabled: boolean
  files: string[]
}
