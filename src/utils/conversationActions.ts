import { ask } from '@tauri-apps/plugin-dialog'
import { useAppStore } from '../stores/appStore'
import { useToastStore } from '../components/ui/Toast'
import { queryClient } from '../queryClient'
import {
  deleteConversation,
  exportFile,
  getConversation,
  setConversationPinned,
  updateConversationTitle,
} from './tauri'
import type { Message } from '../types'

const toast = (type: 'success' | 'error', title: string, message?: string) =>
  useToastStore.getState().add({ type, title, message })
const errText = (e: unknown) => (typeof e === 'string' ? e : e instanceof Error ? e.message : undefined)
const refresh = () => queryClient.invalidateQueries({ queryKey: ['conversations'] })

export async function togglePin(id: string, pinned: boolean) {
  try {
    await setConversationPinned(id, pinned)
    useAppStore.getState().updateConversation(id, { pinned })
    refresh()
  } catch (e) {
    toast('error', 'No se pudo fijar', errText(e))
  }
}

export async function renameConversation(id: string, title: string) {
  const clean = title.trim()
  if (!clean) return
  try {
    await updateConversationTitle(id, clean)
    useAppStore.getState().updateConversation(id, { title: clean })
    refresh()
  } catch (e) {
    toast('error', 'No se pudo renombrar', errText(e))
  }
}

/** Borra una conversación después de confirmarlo. */
export async function removeConversation(id: string, title?: string) {
  let ok = false
  try {
    ok = await ask(`Se borrará «${title || 'Nueva conversación'}» y todos sus mensajes. No se puede deshacer.`, {
      title: 'Eliminar conversación',
      kind: 'warning',
      okLabel: 'Eliminar',
      cancelLabel: 'Cancelar',
    })
  } catch {
    ok = window.confirm('¿Eliminar esta conversación? No se puede deshacer.')
  }
  if (!ok) return
  try {
    await deleteConversation(id)
    const st = useAppStore.getState()
    st.removeConversation(id)
    if (st.activeConversationId === id) st.setActiveConversation(null)
    refresh()
  } catch (e) {
    toast('error', 'No se pudo eliminar', errText(e))
  }
}

const roleTitle = (m: Message, userName: string) => (m.role === 'user' ? userName || 'Tú' : m.role === 'summary' ? 'Resumen (conversación compactada)' : 'Kairos')

/** Conversación en Markdown (sin los resultados internos de las herramientas). */
export function conversationToMarkdown(title: string, messages: Message[], meta: string): string {
  const userName = useAppStore.getState().settings.userName?.trim() ?? ''
  const out = [`# ${title}`, '', `_${meta}_`, '']
  for (const m of messages) {
    if (m.role === 'tool' || m.role === 'system') continue
    const calls = m.toolCalls ?? []
    if (!m.content.trim() && calls.length === 0) continue
    out.push(`## ${roleTitle(m, userName)}`, '')
    if (m.content.trim()) out.push(m.content.trim(), '')
    for (const c of calls) {
      const arg = ['path', 'query', 'command', 'url'].map((k) => c.input?.[k]).find((v) => typeof v === 'string')
      out.push(`> Herramienta: \`${c.name}\`${arg ? ` — ${arg}` : ''}`, '')
    }
  }
  return out.join('\n')
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'conversacion'

export async function exportMarkdown(id: string) {
  try {
    const conv = await getConversation(id)
    const title = conv.title || 'Conversación'
    const meta = `Exportado de Kairos · ${new Date().toLocaleString('es')} · ${conv.modelId}`
    const path = await exportFile(`${safeName(title)}.md`, conversationToMarkdown(title, conv.messages, meta), 'md')
    if (path) toast('success', 'Conversación exportada', path)
  } catch (e) {
    toast('error', 'No se pudo exportar', errText(e))
  }
}

/** Abre la vista de impresión (desde el diálogo del sistema se guarda como PDF). */
export function printConversation(id: string) {
  useAppStore.getState().setPrintConversation(id)
}
