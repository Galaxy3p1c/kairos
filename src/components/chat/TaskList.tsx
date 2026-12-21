import { useState } from 'react'
import { ChevronDown, ListChecks } from 'lucide-react'
import { cn } from '../../utils/helpers'
import type { ToolCall } from '../../types'

export type TaskStatus = 'pending' | 'in_progress' | 'done'
export interface Task { title: string; status: TaskStatus }

/** Tareas de una llamada a update_tasks (lo que no tenga forma de tarea se ignora). */
export function tasksFromCall(call: ToolCall): Task[] {
  const raw = (call.input as { tasks?: unknown }).tasks
  if (!Array.isArray(raw)) return []
  return raw
    .filter((t): t is { title: string; status?: string } => !!t && typeof (t as { title?: unknown }).title === 'string')
    .map((t) => ({
      title: t.title,
      status: t.status === 'done' || t.status === 'in_progress' ? t.status : 'pending',
    }))
}

function StatusDot({ status }: { status: TaskStatus }) {
  if (status === 'done') {
    return (
      <svg viewBox="0 0 16 16" className="h-4 w-4 flex-shrink-0 text-accent task-check" aria-hidden="true">
        <circle cx="8" cy="8" r="7" fill="currentColor" opacity="0.15" />
        <path d="M5 8.2l2 2 4-4.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  }
  if (status === 'in_progress') {
    return (
      <svg viewBox="0 0 16 16" className="h-4 w-4 flex-shrink-0 text-accent" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.25" />
        <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="10 31" strokeLinecap="round" className="task-ring" />
        <circle cx="8" cy="8" r="2.2" fill="currentColor" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4 flex-shrink-0 text-text-muted" aria-hidden="true">
      <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.3" opacity="0.6" />
    </svg>
  )
}

/**
 * Lista de tareas del agente: qué va a hacer y por dónde va.
 * Se pliega con la cabecera; con `compact` solo muestra la tarea en curso (barra fija).
 */
export function TaskList({
  tasks,
  title = 'Tareas',
  defaultOpen = true,
  live = false,
  className,
}: {
  tasks: Task[]
  title?: string
  defaultOpen?: boolean
  /** La respuesta sigue en marcha. */
  live?: boolean
  className?: string
}) {
  const [open, setOpen] = useState(defaultOpen)
  const done = tasks.filter((t) => t.status === 'done').length
  const current = tasks.find((t) => t.status === 'in_progress')
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0

  return (
    <div className={cn('rounded-xl border border-border bg-surface text-sm overflow-hidden', className)}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-surface-elevated/60 transition-colors"
        aria-expanded={open}
      >
        <ListChecks className="h-4 w-4 text-accent flex-shrink-0" />
        <span className="font-medium text-text">{title}</span>
        {!open && current && <span className="truncate text-text-muted">· {current.title}</span>}
        <span className="ml-auto flex items-center gap-2 flex-shrink-0">
          <span className="relative h-1 w-14 overflow-hidden rounded-full bg-border" aria-hidden="true">
            <span className="absolute inset-y-0 left-0 rounded-full bg-accent transition-[width] duration-500" style={{ width: `${pct}%` }} />
          </span>
          <span className="text-xs tabular-nums text-text-muted">{done}/{tasks.length}</span>
          <ChevronDown className={cn('h-4 w-4 text-text-muted transition-transform', open && 'rotate-180')} />
        </span>
      </button>
      {open && (
        <ol className="border-t border-border px-3 py-2 space-y-1.5" aria-live={live ? 'polite' : undefined}>
          {tasks.map((t, i) => (
            <li
              key={`${i}-${t.title}`}
              className="task-row-in flex items-start gap-2.5"
              style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}
            >
              <span className="mt-0.5"><StatusDot status={t.status} /></span>
              <span
                className={cn(
                  'leading-snug',
                  t.status === 'done' && 'task-done-title text-text-muted',
                  t.status === 'in_progress' && 'text-text font-medium',
                  t.status === 'pending' && 'text-text-muted'
                )}
              >
                {t.title}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
