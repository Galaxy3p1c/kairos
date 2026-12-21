import { useState } from 'react'
import { MessageCircleQuestion, CornerDownLeft, Check, Loader2 } from 'lucide-react'
import { cn } from '../../utils/helpers'
import { useAppStore } from '../../stores/appStore'
import { answerQuestion } from '../../utils/tauri'
import { useToast } from '../ui/Toast'
import type { ToolCall, ToolResult } from '../../types'

interface Option { label: string; description?: string }

const ANSWER_PREFIX = 'Respuesta del usuario: '

/** Lo que el modelo preguntó (ask_user). */
function parse(call: ToolCall): { question: string; options: Option[] } {
  const input = call.input as { question?: unknown; options?: unknown }
  const question = typeof input.question === 'string' ? input.question : ''
  const options = Array.isArray(input.options)
    ? input.options
        .map((o) => (typeof o === 'string' ? { label: o } : o))
        .filter((o): o is Option => !!o && typeof (o as Option).label === 'string' && !!(o as Option).label.trim())
        .slice(0, 6)
    : []
  return { question, options }
}

/** Envía la respuesta a la pregunta pendiente de una conversación. */
export async function sendAnswer(answer: string): Promise<boolean> {
  const st = useAppStore.getState()
  const q = st.pendingQuestion
  if (!q || !answer.trim()) return false
  await answerQuestion(q.requestId, answer.trim())
  st.setPendingQuestion(null)
  return true
}

/**
 * Pregunta de Kairos al usuario: opciones para elegir con un clic o respuesta libre
 * (también se puede contestar escribiendo en la barra de mensajes).
 */
export function QuestionCard({ call, result }: { call: ToolCall; result?: ToolResult }) {
  const pending = useAppStore((s) => s.pendingQuestion)
  const isPending = pending?.toolCallId === call.id
  const { question, options } = parse(call)
  const [other, setOther] = useState('')
  const [sending, setSending] = useState<string | null>(null)
  const { error } = useToast()
  const answered = result?.content.startsWith(ANSWER_PREFIX) ? result.content.slice(ANSWER_PREFIX.length) : null

  const answer = async (text: string) => {
    if (!text.trim() || sending) return
    setSending(text)
    try {
      await sendAnswer(text)
    } catch (e) {
      error('No se pudo enviar la respuesta', typeof e === 'string' ? e : String(e))
    } finally {
      setSending(null)
    }
  }

  return (
    <div
      className={cn(
        'rounded-xl border p-4 space-y-3 text-sm animate-in',
        isPending ? 'border-accent/40 bg-accent/5 shadow-md' : 'border-border bg-surface'
      )}
      role={isPending ? 'group' : undefined}
      aria-label="Pregunta de Kairos"
    >
      <div className="flex items-start gap-2.5">
        <span className={cn('mt-0.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full', isPending ? 'bg-accent text-on-accent' : 'bg-accent/15 text-accent')}>
          <MessageCircleQuestion className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs text-text-muted mb-0.5">{isPending ? 'Kairos necesita saber' : 'Kairos preguntó'}</p>
          <p className="font-medium text-text leading-snug whitespace-pre-wrap">{question || 'Pregunta sin texto'}</p>
        </div>
      </div>

      {answered !== null ? (
        <div className="flex items-center gap-2 pl-8 text-text">
          <Check className="h-4 w-4 text-success flex-shrink-0" />
          <span className="rounded-lg bg-surface-elevated px-2.5 py-1">{answered}</span>
        </div>
      ) : isPending ? (
        <div className="space-y-2 pl-8">
          {options.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {options.map((o, i) => (
                <button
                  key={i}
                  type="button"
                  disabled={!!sending}
                  onClick={() => answer(o.label)}
                  className="group/opt flex max-w-full items-start gap-2 rounded-lg border border-border bg-surface-elevated px-3 py-2 text-left transition-all hover:border-accent/50 hover:bg-accent/10 active:scale-[0.98] disabled:opacity-60"
                  style={{ animation: `task-row-in 260ms var(--motion-ease) ${i * 50}ms both` }}
                >
                  <span className="mt-px flex h-4 w-4 flex-shrink-0 items-center justify-center rounded text-[10px] font-medium tabular-nums text-text-muted ring-1 ring-border group-hover/opt:text-accent group-hover/opt:ring-accent/50">
                    {sending === o.label ? <Loader2 className="h-3 w-3 animate-spin" /> : i + 1}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-text">{o.label}</span>
                    {o.description && <span className="block text-xs text-text-muted">{o.description}</span>}
                  </span>
                </button>
              ))}
            </div>
          )}
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              answer(other)
            }}
          >
            <input
              value={other}
              onChange={(e) => setOther(e.target.value)}
              placeholder={options.length ? 'Otra respuesta…' : 'Tu respuesta…'}
              className="min-w-0 flex-1 rounded-lg border border-border-input bg-bg px-3 py-1.5 text-sm text-text placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-accent/40"
              aria-label="Escribir otra respuesta"
            />
            <button
              type="submit"
              disabled={!other.trim() || !!sending}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-on-accent transition-opacity disabled:opacity-40"
              aria-label="Enviar respuesta"
            >
              <CornerDownLeft className="h-4 w-4" />
            </button>
          </form>
        </div>
      ) : !result ? (
        <p className="pl-8 text-xs text-text-muted">Sin respuesta</p>
      ) : null}
    </div>
  )
}
