import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { useAppStore } from '../../stores/appStore'
import { getConversation, printWindow } from '../../utils/tauri'
import { useToast } from '../ui/Toast'
import { MarkdownRenderer } from './MarkdownRenderer'

/**
 * Vista que solo existe al imprimir: la conversación limpia, sin barra lateral ni botones.
 * Desde el diálogo de impresión del sistema se puede guardar como PDF.
 */
export function PrintView() {
  const id = useAppStore((s) => s.printConversationId)
  const userName = useAppStore((s) => s.settings.userName?.trim()) || 'Tú'
  const { error } = useToast()
  const { data } = useQuery({
    queryKey: ['print', id],
    queryFn: () => getConversation(id!),
    enabled: !!id,
    staleTime: 0,
  })

  useEffect(() => {
    if (!id || !data || data.id !== id) return
    const done = () => useAppStore.getState().setPrintConversation(null)
    window.addEventListener('afterprint', done, { once: true })
    // Se deja un momento para que el Markdown termine de pintarse.
    const t = setTimeout(() => {
      printWindow()
        .catch(() => { try { window.print() } catch { /* sin impresión */ } })
        .catch((e) => error('No se pudo imprimir', String(e)))
      // Por si el sistema no avisa al cerrar el diálogo.
      setTimeout(done, 60_000)
    }, 400)
    return () => {
      clearTimeout(t)
      window.removeEventListener('afterprint', done)
    }
  }, [id, data, error])

  if (!id || !data) return null
  const messages = data.messages.filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim())

  return createPortal(
    <div className="print-view">
      <h1>{data.title || 'Conversación'}</h1>
      <p className="print-meta">Kairos · {new Date().toLocaleString('es')} · {data.modelId}</p>
      {messages.map((m) => (
        <section key={m.id} className={m.role === 'user' ? 'print-user' : 'print-assistant'}>
          <h2>{m.role === 'user' ? userName : 'Kairos'}</h2>
          <MarkdownRenderer content={m.content} />
        </section>
      ))}
    </div>,
    document.body
  )
}
