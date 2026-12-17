import { useEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { ArrowUp } from 'lucide-react'
import { useSettings } from '../hooks'
import { hideQuickWindow, quickSubmit } from '../utils/tauri'
import { KairosMark } from './brand/Logo'

/**
 * Ventana rápida (⌥ Espacio): una sola barra para preguntar desde cualquier app.
 * Al enviar se abre Kairos con la respuesta en una conversación nueva.
 */
export function QuickAsk() {
  useSettings() // tema y color de acento
  const [text, setText] = useState('')
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    document.body.classList.add('quick-window')
    ref.current?.focus()
    const subs = [
      listen('quick-open', () => {
        setText('')
        setTimeout(() => ref.current?.focus(), 30)
      }),
      // Se esconde al hacer clic fuera.
      getCurrentWindow().onFocusChanged(({ payload: focused }) => {
        if (!focused) hideQuickWindow().catch(() => {})
      }),
    ]
    return () => subs.forEach((p) => p.then((u) => u()).catch(() => {}))
  }, [])

  const submit = async () => {
    const q = text.trim()
    if (!q) return
    setText('')
    await quickSubmit(q).catch(() => {})
  }

  return (
    <div className="h-screen w-screen flex items-center gap-3 px-4 bg-surface-elevated border border-border-input">
      <KairosMark className="w-8 h-8 flex-shrink-0" />
      <input
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); submit() }
          if (e.key === 'Escape') { e.preventDefault(); hideQuickWindow().catch(() => {}) }
        }}
        placeholder="Pregúntale algo a Kairos…"
        className="flex-1 min-w-0 bg-transparent outline-none focus-visible:outline-none focus-visible:shadow-none text-lg text-text placeholder:text-text-muted"
        aria-label="Pregunta rápida"
      />
      <button
        onClick={submit}
        disabled={!text.trim()}
        className="h-10 w-10 flex-shrink-0 rounded-xl flex items-center justify-center bg-accent text-on-accent disabled:bg-border-input disabled:text-text-muted transition-colors"
        aria-label="Enviar"
      >
        <ArrowUp className="h-5 w-5" strokeWidth={2.5} />
      </button>
    </div>
  )
}

/** Etiqueta de la ventana actual ("main" fuera de Tauri). */
export function currentWindowLabel(): string {
  try {
    return getCurrentWindow().label
  } catch {
    return 'main'
  }
}
