import type { LucideIcon } from 'lucide-react'
import {
  Plus, Cpu, FolderOpen, Pencil, Pin, FileDown, Printer, Trash2, BookText, Settings, UserRound,
  KeyRound, Wrench, Keyboard, Plug, Sparkles, Palette, ShieldCheck, Columns3, Type, Bell, Download,
  RefreshCw,
} from 'lucide-react'
import { useAppStore } from '../stores/appStore'
import { useToastStore } from '../components/ui/Toast'
import { queryClient } from '../queryClient'
import { updateSettings } from './tauri'
import { startNewConversation, changeProject } from './newConversation'
import { exportMarkdown, printConversation, removeConversation, renameConversation, togglePin } from './conversationActions'
import { resendFrom } from './sendMessage'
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
  /** Solo tiene sentido con una conversación abierta. */
  needsConversation?: boolean
  run: (arg: string) => unknown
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
    toast('success', done)
  } catch (e) {
    toast('error', 'No se pudo cambiar el ajuste', typeof e === 'string' ? e : String(e))
  }
}

const activeId = () => useAppStore.getState().activeConversationId
const settings = (tab: string) => () => useAppStore.getState().openSettings(tab)

export const SLASH_COMMANDS: SlashCommand[] = [
  // Conversación
  { name: 'nuevo', aliases: ['new', 'clear', 'limpiar'], description: 'Empezar una conversación nueva', icon: Plus,
    run: () => { startNewConversation().then((c) => c && setTimeout(() => emit('kairos:focus-composer'), 50)) } },
  { name: 'modelo', aliases: ['model'], description: 'Cambiar de modelo o de proveedor', icon: Cpu,
    run: () => emit('kairos:open-model-picker') },
  { name: 'proyecto', aliases: ['project', 'carpeta'], description: 'Elegir la carpeta del proyecto', icon: FolderOpen, needsConversation: true,
    run: () => changeProject(activeId()!) },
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
  return SLASH_COMMANDS.find((c) => c.name === n || c.aliases?.includes(n))
}

/** Comandos que coinciden con lo escrito: primero los que empiezan igual. */
export function matchCommands(query: string, hasConversation: boolean): SlashCommand[] {
  const q = query.toLowerCase()
  const usable = SLASH_COMMANDS.filter((c) => hasConversation || !c.needsConversation)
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
