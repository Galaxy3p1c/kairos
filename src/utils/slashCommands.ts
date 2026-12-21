import type { LucideIcon } from 'lucide-react'
import {
  Plus, Cpu, FolderOpen, Pencil, Pin, FileDown, Printer, Trash2, BookText, Settings, UserRound,
  KeyRound, Wrench, Keyboard, Plug, Sparkles, Palette, ShieldCheck, Columns3, Type, Bell, Download,
  RefreshCw, Archive, Gauge, FileText, Search, ScanSearch, Feather, Wand2, Leaf, ClipboardList, Brain, FolderKanban,
} from 'lucide-react'
import { useAppStore } from '../stores/appStore'
import { useToastStore } from '../components/ui/Toast'
import { queryClient } from '../queryClient'
import { updateSettings, compactConversation, conversationContext, openProjectMemory } from './tauri'
import { startNewConversation, changeProject, chooseCodeProject } from './newConversation'
import { exportMarkdown, printConversation, removeConversation, renameConversation, togglePin } from './conversationActions'
import { resendFrom, sendChatMessage } from './sendMessage'
import type { SettingsUpdate } from '../types'

export interface CommandArg {
  value: string
  label: string
}

export interface SlashCommand {
  name: string
  /** Otros nombres con los que también funciona. */
  aliases?: string[]
  description: string
  icon: LucideIcon
  /** Opciones fijas que se autocompletan tras el espacio. */
  args?: CommandArg[]
  /** Texto libre tras el espacio (por ejemplo, el nuevo nombre). */
  argHint?: string
  /** El texto tras el espacio es opcional (Enter lo ejecuta aunque esté vacío). */
  optionalArg?: boolean
  /** Solo tiene sentido con una conversación abierta. */
  needsConversation?: boolean
  /** Solo en Kairos Code (trabaja con la carpeta del proyecto). */
  codeOnly?: boolean
  /** Solo en el chat (en Kairos Code manda el modo ahorro). */
  chatOnly?: boolean
  run: (arg: string) => unknown
}

/** ¿Se está en Kairos Code? (la conversación abierta, o la sección si no hay ninguna) */
const inCode = () => {
  const st = useAppStore.getState()
  const c = st.conversations.find((x) => x.id === st.activeConversationId)
  return c ? c.mode === 'code' : st.currentView === 'code'
}

const toast = (type: 'success' | 'error' | 'info', title: string, message?: string) =>
  useToastStore.getState().add({ type, title, message })

const emit = (name: string) => window.dispatchEvent(new Event(name))

/** Cambia un ajuste y lo aplica al momento. */
async function setSetting(updates: SettingsUpdate, done: string) {
  try {
    const s = await updateSettings(updates)
    useAppStore.getState().setSettings(s)
    queryClient.setQueryData(['settings'], s)
    queryClient.invalidateQueries({ queryKey: ['context'] })
    queryClient.invalidateQueries({ queryKey: ['usage'] })
    toast('success', done)
  } catch (e) {
    toast('error', 'No se pudo cambiar el ajuste', typeof e === 'string' ? e : String(e))
  }
}

const activeId = () => useAppStore.getState().activeConversationId
const fmt = (n: number) => n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : String(n)

/** /compact [instrucciones]: resume la conversación y sigue desde el resumen. */
export async function compact(instructions: string) {
  const st = useAppStore.getState()
  const cid = activeId()!
  if (st.isStreaming) return toast('info', 'Espera a que termine la respuesta')
  toast('info', 'Compactando la conversación…', 'Kairos está resumiendo lo anterior')
  st.setStreaming(true, undefined, cid)
  try {
    const summary = await compactConversation(cid, instructions)
    useAppStore.getState().addMessage(cid, summary)
    toast('success', 'Conversación compactada', 'Kairos seguirá a partir del resumen')
  } catch (e) {
    toast('error', 'No se pudo compactar', typeof e === 'string' ? e : String(e))
  } finally {
    useAppStore.getState().setStreaming(false)
    queryClient.invalidateQueries({ queryKey: ['conversation', cid] })
    queryClient.invalidateQueries({ queryKey: ['usage'] })
    queryClient.invalidateQueries({ queryKey: ['context'] })
  }
}

/** Envía un prompt preparado como si lo hubiera escrito el usuario. */
const ask = (content: string) => () => {
  if (useAppStore.getState().isStreaming) return toast('info', 'Espera a que termine la respuesta')
  sendChatMessage({ content })
}

const INIT_PROMPT = `Analiza este proyecto y crea un archivo KAIROS.md en su raíz con instrucciones para futuras conversaciones (como CLAUDE.md en Claude Code). Explora primero la estructura y los archivos clave (README, package.json, Cargo.toml, configuración…). Incluye:
- Qué es el proyecto y su arquitectura en pocas líneas.
- Comandos para instalar, ejecutar, compilar y probar.
- Convenciones de código y de estilo que veas.
- Cosas no obvias que conviene saber antes de tocar el código.
Sé conciso: solo lo útil. Si ya existe KAIROS.md o CLAUDE.md, mejóralo en lugar de empezar de cero.`

const REVIEW_PROMPT = `Revisa los cambios pendientes de este proyecto como haría un buen revisor de código. Si es un repositorio git, mira el diff (git status y git diff). Busca fallos, casos límite, problemas de seguridad y de rendimiento y código mejorable. Para cada hallazgo indica archivo y línea, el problema y cómo arreglarlo, de más grave a menos. No cambies nada todavía.`

const SECURITY_PROMPT = `Haz una revisión de seguridad de los cambios pendientes de este proyecto (git diff si es un repositorio). Busca inyecciones, secretos en el código, validación de entradas, permisos, dependencias peligrosas y datos sensibles expuestos. Para cada hallazgo: archivo, riesgo, gravedad y cómo arreglarlo. No cambies nada todavía.`
const settings = (tab: string) => () => useAppStore.getState().openSettings(tab)

export const SLASH_COMMANDS: SlashCommand[] = [
  // Conversación
  { name: 'nuevo', aliases: ['new', 'clear', 'limpiar'], description: 'Empezar una conversación nueva', icon: Plus,
    run: () => { startNewConversation().then((c) => c && setTimeout(() => emit('kairos:focus-composer'), 50)) } },
  { name: 'modelo', aliases: ['model'], description: 'Cambiar de modelo o de proveedor', icon: Cpu,
    run: () => emit('kairos:open-model-picker') },
  { name: 'proyecto', aliases: ['project', 'carpeta'], description: 'Elegir la carpeta del proyecto', icon: FolderOpen, codeOnly: true,
    run: () => (activeId() ? changeProject(activeId()!) : chooseCodeProject()) },
  { name: 'renombrar', aliases: ['rename', 'titulo'], description: 'Cambiar el nombre de la conversación', icon: Pencil, needsConversation: true,
    argHint: 'nuevo nombre',
    run: (arg) => (arg.trim() ? renameConversation(activeId()!, arg) : toast('info', 'Escribe el nombre', 'Por ejemplo: /renombrar Viaje a Japón')) },
  { name: 'fijar', aliases: ['pin'], description: 'Fijar o soltar la conversación arriba de la lista', icon: Pin, needsConversation: true,
    run: () => {
      const c = useAppStore.getState().conversations.find((x) => x.id === activeId())
      if (c) togglePin(c.id, !c.pinned)
    } },
  { name: 'reintentar', aliases: ['retry', 'regenerar'], description: 'Volver a generar la última respuesta', icon: RefreshCw, needsConversation: true,
    run: () => {
      const st = useAppStore.getState()
      const last = [...(st.messages[activeId()!] ?? [])].reverse().find((m) => m.role === 'user')
      if (last) resendFrom(last.id)
      else toast('info', 'Todavía no hay nada que reintentar')
    } },
  { name: 'exportar', aliases: ['export', 'markdown'], description: 'Guardar la conversación en Markdown', icon: FileDown, needsConversation: true,
    run: () => exportMarkdown(activeId()!) },
  { name: 'pdf', aliases: ['imprimir', 'print'], description: 'Imprimir o guardar la conversación como PDF', icon: Printer, needsConversation: true,
    run: () => printConversation(activeId()!) },
  { name: 'borrar', aliases: ['delete', 'eliminar'], description: 'Eliminar esta conversación', icon: Trash2, needsConversation: true,
    run: () => {
      const c = useAppStore.getState().conversations.find((x) => x.id === activeId())
      removeConversation(activeId()!, c?.title)
    } },
  { name: 'compact', aliases: ['compactar', 'resumir'], description: 'Resumir la conversación para liberar contexto y seguir', icon: Archive, needsConversation: true,
    argHint: 'instrucciones', optionalArg: true,
    run: (arg) => compact(arg) },
  { name: 'context', aliases: ['contexto'], description: 'Ver cuánto contexto está usando la conversación', icon: Gauge, needsConversation: true,
    run: async () => {
      const c = await conversationContext(activeId()!)
      const pct = c.window ? Math.round((c.used / c.window) * 100) : 0
      toast('info', `Contexto: ${fmt(c.used)} de ${fmt(c.window)} tokens (${pct} %)`,
        `${c.model}${c.limit && c.limit < c.modelWindow ? ` · límite ${fmt(c.limit)} de ${fmt(c.modelWindow)}` : ''}` +
        ` · autocompact ${c.autoCompact ? `a los ${fmt(c.threshold)} tokens` : 'desactivado'}` +
        (c.estimated ? ' · estimado' : '') + (c.savingMode ? ' · modo ahorro' : '') +
        (c.memoryFile ? ` · usando ${c.memoryFile}` : ''))
    } },
  { name: 'autocompact', aliases: ['autocompactar'], description: 'Compactar solo al llenarse el contexto', icon: Archive,
    args: [
      { value: 'si', label: 'Activar' },
      { value: 'no', label: 'Desactivar' },
      { value: '175k', label: 'Compactar a los 175k tokens (por defecto)' },
      { value: '100k', label: 'Compactar a los 100k tokens' },
      { value: '70%', label: 'Compactar al 70 % del contexto' },
      { value: '90%', label: 'Compactar al 90 % del contexto' },
    ],
    run: (arg) => {
      const tk = /^(\d+(?:[.,]\d+)?)\s*k$/i.exec(arg) ?? (/^\d{4,}$/.test(arg) ? [arg, String(Number(arg) / 1000)] : null)
      if (tk) {
        const n = Math.round(parseFloat(tk[1].replace(',', '.')) * 1000)
        if (n < 8000) return toast('info', 'Mínimo 8k tokens')
        return setSetting({ autoCompact: true, autocompactTokens: n }, `Autocompact a los ${fmt(n)} tokens`)
      }
      const n = Number(arg.replace('%', ''))
      if (arg && Number.isFinite(n)) {
        if (n < 50 || n > 95) return toast('info', 'Elige un porcentaje entre 50 y 95')
        return setSetting({ autoCompact: true, autocompactTokens: 0, autocompactPercent: Math.round(n) }, `Autocompact al ${Math.round(n)} %`)
      }
      const on = ['si', 'sí', 'on', 'true'].includes(arg) ? true : ['no', 'off', 'false'].includes(arg) ? false : null
      return on === null ? toast('info', 'Escribe si, no, tokens (175k) o un porcentaje (80%)') : setSetting({ autoCompact: on }, on ? 'Autocompact activado' : 'Autocompact desactivado')
    } },
  { name: 'limite', aliases: ['context-limit', 'limite-contexto', 'límite'], description: 'Hasta cuánto contexto puede usar cada conversación', icon: Gauge,
    args: [
      { value: 'max', label: 'Todo el del modelo' },
      { value: '32k', label: '32k tokens' },
      { value: '64k', label: '64k tokens' },
      { value: '100k', label: '100k tokens' },
      { value: '200k', label: '200k tokens' },
      { value: '500k', label: '500k tokens' },
    ],
    run: (arg) => {
      if (['max', 'todo', 'sin', '0'].includes(arg)) return setSetting({ contextLimit: 0 }, 'Sin límite: todo el contexto del modelo')
      const m = /^(\d+(?:[.,]\d+)?)\s*(k|m)?$/.exec(arg)
      if (!m) return toast('info', 'Escribe un tamaño', 'Por ejemplo: /limite 64k o /limite max')
      const n = Math.round(parseFloat(m[1].replace(',', '.')) * (m[2] === 'm' ? 1_000_000 : m[2] === 'k' ? 1000 : 1))
      if (n < 4000) return toast('info', 'Mínimo 4k tokens')
      return setSetting({ contextLimit: n }, `Límite de contexto: ${fmt(n)} tokens`)
    } },
  { name: 'plan', description: 'Modo plan: Kairos investiga y propone un plan antes de cambiar nada (Mayús+Tab)', icon: ClipboardList, codeOnly: true,
    args: [
      { value: 'si', label: 'Activar' },
      { value: 'no', label: 'Desactivar' },
    ],
    run: (arg) => {
      const st = useAppStore.getState()
      const on = ['si', 'sí', 'on', 'true'].includes(arg) ? true : ['no', 'off', 'false'].includes(arg) ? false : !st.planMode
      st.setPlanMode(on)
      toast('success', on ? 'Modo plan activado' : 'Modo plan desactivado', on ? 'Kairos propondrá un plan sin cambiar nada' : undefined)
    } },
  { name: 'proyecto', aliases: ['project', 'proyectos'], description: 'Crear un proyecto o editar el de esta conversación (instrucciones y archivos comunes)', icon: FolderKanban, chatOnly: true,
    run: () => {
      const st = useAppStore.getState()
      const conv = st.conversations.find((c) => c.id === st.activeConversationId)
      st.setEditingProject(conv?.projectId ?? 'new')
    } },
  { name: 'think', aliases: ['pensar', 'razonar'], description: 'Pensamiento extendido: el modelo razona antes de responder (si lo admite)', icon: Brain,
    args: [
      { value: 'si', label: 'Activar' },
      { value: 'no', label: 'Desactivar' },
    ],
    run: (arg) => {
      const st = useAppStore.getState()
      const on = ['si', 'sí', 'on', 'true'].includes(arg) ? true : ['no', 'off', 'false'].includes(arg) ? false : !st.thinkingEnabled
      st.setThinkingEnabled(on)
      toast('success', on ? 'Pensamiento extendido activado' : 'Pensamiento extendido desactivado', on ? 'Solo se aplica en los modelos que lo admiten' : undefined)
    } },
  { name: 'ahorro', aliases: ['saving', 'caveman', 'eco'], description: 'Modo ahorro de Kairos Code: gastar los mínimos tokens posibles', icon: Leaf, codeOnly: true,
    args: [
      { value: 'si', label: 'Activar' },
      { value: 'no', label: 'Desactivar' },
    ],
    run: (arg) => {
      const cur = useAppStore.getState().settings.savingMode ?? false
      const on = ['si', 'sí', 'on', 'true'].includes(arg) ? true : ['no', 'off', 'false'].includes(arg) ? false : !cur
      return setSetting({ savingMode: on }, on ? 'Modo ahorro activado' : 'Modo ahorro desactivado')
    } },
  { name: 'cost', aliases: ['uso', 'usage', 'coste'], description: 'Tokens gastados y saldo de tu cuenta', icon: Gauge,
    run: () => emit('kairos:open-usage') },
  { name: 'init', description: 'Crear KAIROS.md con instrucciones del proyecto (como CLAUDE.md)', icon: Wand2, needsConversation: true, codeOnly: true,
    run: () => {
      const c = useAppStore.getState().conversations.find((x) => x.id === activeId())
      if (!c?.workspace) return toast('info', 'Primero elige el proyecto', 'Usa /proyecto para elegir la carpeta')
      ask(INIT_PROMPT)()
    } },
  { name: 'memory', aliases: ['memoria'], description: 'Abrir KAIROS.md / CLAUDE.md del proyecto para editarlo', icon: FileText, needsConversation: true, codeOnly: true,
    run: async () => {
      try {
        const path = await openProjectMemory(activeId()!)
        toast('success', 'Instrucciones del proyecto abiertas', path)
      } catch (e) {
        toast('info', typeof e === 'string' ? e : String(e))
      }
    } },
  { name: 'review', aliases: ['revisar'], description: 'Revisar los cambios pendientes del proyecto', icon: ScanSearch, needsConversation: true, codeOnly: true,
    run: ask(REVIEW_PROMPT) },
  { name: 'security-review', aliases: ['seguridad'], description: 'Revisión de seguridad de los cambios pendientes', icon: ShieldCheck, needsConversation: true, codeOnly: true,
    run: ask(SECURITY_PROMPT) },
  { name: 'resume', aliases: ['reanudar', 'buscar'], description: 'Buscar y retomar una conversación anterior', icon: Search,
    run: () => {
      const st = useAppStore.getState()
      if (!st.sidebarOpen) st.setSidebarOpen(true)
      setTimeout(() => emit('kairos:focus-search'), 30)
    } },
  { name: 'estilo', aliases: ['style', 'output-style'], description: 'Cómo te responde Kairos en el chat', icon: Feather, chatOnly: true,
    args: [
      { value: 'normal', label: 'Normal' },
      { value: 'conciso', label: 'Conciso: directo y breve' },
      { value: 'explicativo', label: 'Explicativo: paso a paso, como un profesor' },
      { value: 'formal', label: 'Formal: tono profesional' },
    ],
    run: (arg) => {
      const ok = ['normal', 'conciso', 'explicativo', 'formal'].includes(arg)
      return ok ? setSetting({ responseStyle: arg as 'normal' }, `Estilo: ${arg}`) : toast('info', 'Elige un estilo', 'normal, conciso, explicativo o formal')
    } },
  { name: 'plantillas', aliases: ['templates'], description: 'Abrir tus plantillas de prompts', icon: BookText,
    run: () => emit('kairos:open-templates') },

  // Ajustes rápidos
  { name: 'tema', aliases: ['theme'], description: 'Cambiar entre tema claro y oscuro', icon: Palette,
    args: [{ value: 'oscuro', label: 'Oscuro' }, { value: 'claro', label: 'Claro' }, { value: 'sistema', label: 'Como el sistema' }],
    run: (arg) => {
      const theme = ({ oscuro: 'dark', claro: 'light', sistema: 'system', dark: 'dark', light: 'light', system: 'system' } as const)[arg as 'oscuro']
      return theme ? setSetting({ theme }, `Tema ${arg}`) : toast('info', 'Elige un tema', 'oscuro, claro o sistema')
    } },
  { name: 'permisos', aliases: ['permissions'], description: 'Cuándo pide permiso Kairos antes de usar herramientas', icon: ShieldCheck,
    args: [
      { value: 'preguntar', label: 'Preguntar siempre' },
      { value: 'peligrosas', label: 'Solo las peligrosas (escribir archivos, comandos)' },
      { value: 'nunca', label: 'No preguntar nunca' },
    ],
    run: (arg) => {
      const mode = ({ preguntar: 'ask', peligrosas: 'dangerous', nunca: 'never' } as const)[arg as 'preguntar']
      return mode ? setSetting({ toolPermission: mode }, `Permisos: ${arg}`) : toast('info', 'Elige un modo', 'preguntar, peligrosas o nunca')
    } },
  { name: 'ancho', aliases: ['width'], description: 'Ancho del chat', icon: Columns3,
    args: [{ value: 'estrecho', label: 'Estrecho' }, { value: 'normal', label: 'Normal' }, { value: 'ancho', label: 'Ancho' }],
    run: (arg) => {
      const w = ({ estrecho: 'narrow', normal: 'normal', ancho: 'wide' } as const)[arg as 'normal']
      return w ? setSetting({ chatWidth: w }, `Ancho del chat: ${arg}`) : toast('info', 'Elige un ancho', 'estrecho, normal o ancho')
    } },
  { name: 'letra', aliases: ['font', 'fuente'], description: 'Tamaño de la letra del chat', icon: Type,
    args: [{ value: '13', label: 'Pequeña (13 px)' }, { value: '15', label: 'Normal (15 px)' }, { value: '17', label: 'Grande (17 px)' }, { value: '19', label: 'Muy grande (19 px)' }],
    run: (arg) => {
      const n = Number(arg)
      return n >= 12 && n <= 20 ? setSetting({ fontSize: n }, `Letra: ${n} px`) : toast('info', 'Elige un tamaño', 'entre 12 y 20')
    } },
  { name: 'avisos', aliases: ['notificaciones', 'notifications'], description: 'Avisar al terminar cuando estás en otra app', icon: Bell,
    args: [{ value: 'si', label: 'Activar' }, { value: 'no', label: 'Desactivar' }],
    run: (arg) => {
      const on = ['si', 'sí', 'on'].includes(arg) ? true : ['no', 'off'].includes(arg) ? false : null
      return on === null ? toast('info', 'Escribe si o no') : setSetting({ notifyOnDone: on }, on ? 'Avisos activados' : 'Avisos desactivados')
    } },
  { name: 'actualizar', aliases: ['update'], description: 'Buscar una versión nueva de Kairos', icon: Download,
    run: () => emit('kairos:check-updates') },

  // Pantallas
  { name: 'config', aliases: ['ajustes', 'settings'], description: 'Abrir la configuración', icon: Settings, run: settings('general') },
  { name: 'perfil', aliases: ['profile'], description: 'Tu nombre, foto e instrucciones para Kairos', icon: UserRound, run: settings('profile') },
  { name: 'proveedores', aliases: ['providers', 'claves'], description: 'Añadir proveedores y API keys', icon: KeyRound, run: settings('providers') },
  { name: 'herramientas', aliases: ['tools'], description: 'Búsqueda web, archivos, comandos y carpetas', icon: Wrench, run: settings('tools') },
  { name: 'atajos', aliases: ['shortcuts', 'ayuda', 'help'], description: 'Ver los atajos de teclado', icon: Keyboard, run: settings('shortcuts') },
  { name: 'conectores', aliases: ['mcp', 'connectors'], description: 'Gestionar los conectores (servidores MCP)', icon: Plug,
    run: () => useAppStore.getState().setCurrentView('connectors') },
  { name: 'skills', description: 'Ver e instalar skills', icon: Sparkles,
    run: () => useAppStore.getState().setCurrentView('skills') },
]

/** Busca un comando por nombre o alias (sin la barra). */
export function findCommand(name: string): SlashCommand | undefined {
  const n = name.toLowerCase()
  const all = SLASH_COMMANDS.filter((c) => c.name === n || c.aliases?.includes(n))
  // Un mismo nombre puede existir en el chat y en Kairos Code (p. ej. /proyecto): gana el del modo actual.
  return all.find((c) => (!c.codeOnly || inCode()) && (!c.chatOnly || !inCode())) ?? all[0]
}

/** Comandos que coinciden con lo escrito: primero los que empiezan igual. */
export function matchCommands(query: string, hasConversation: boolean): SlashCommand[] {
  const q = query.toLowerCase()
  const usable = SLASH_COMMANDS.filter((c) => (hasConversation || !c.needsConversation) && (!c.codeOnly || inCode()) && (!c.chatOnly || !inCode()))
  if (!q) return usable
  const score = (c: SlashCommand) => {
    const aliases = c.aliases ?? []
    if (c.name.startsWith(q)) return 0
    if (aliases.some((n) => n.startsWith(q))) return 1
    if (c.name.includes(q) || aliases.some((n) => n.includes(q))) return 2
    if (c.description.toLowerCase().includes(q)) return 3
    return -1
  }
  return usable
    .map((c) => [score(c), c] as const)
    .filter(([s]) => s >= 0)
    .sort((a, b) => a[0] - b[0])
    .map(([, c]) => c)
}

/** Ejecuta «/comando argumento». Devuelve false si el texto no es un comando de Kairos. */
export function runCommandText(text: string, hasConversation: boolean): boolean {
  const m = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim())
  if (!m) return false
  const cmd = findCommand(m[1])
  if (!cmd) return false
  if (cmd.codeOnly && !inCode()) {
    toast('info', `/${cmd.name} es de Kairos Code`, 'Ábrelo en Kairos Code')
    return true
  }
  if (cmd.chatOnly && inCode()) {
    toast('info', `/${cmd.name} es del chat`, cmd.name === 'estilo' ? 'En Kairos Code, usa el modo ahorro (/ahorro)' : 'Ábrelo en el chat')
    return true
  }
  if (cmd.needsConversation && !hasConversation) {
    toast('info', `/${cmd.name} necesita una conversación abierta`)
    return true
  }
  const arg = (m[2] ?? '').trim()
  Promise.resolve(cmd.run(cmd.args ? arg.toLowerCase() : arg)).catch((e) =>
    toast('error', `No se pudo ejecutar /${cmd.name}`, String(e))
  )
  return true
}
