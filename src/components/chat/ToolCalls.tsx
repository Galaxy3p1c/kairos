import { useMemo, useState } from 'react'
import {
  Globe, Search, FileText, FilePen, FolderOpen, Terminal, Plug, ChevronDown,
  Loader2, Check, X, ShieldAlert, ShieldQuestion, Undo2, FileDiff, ListChecks,
} from 'lucide-react'
import { DiffView, diffStats } from './DiffView'
import { useToast } from '../ui/Toast'
import { cn } from '../../utils/helpers'
import { Button } from '../ui'
import { useAppStore } from '../../stores/appStore'
import { respondToolApproval, revertFileChange } from '../../utils/tauri'
import type { ToolCall, ToolResult, ToolApprovalRequest } from '../../types'

const TOOL_INFO: Record<string, { label: string; icon: typeof Globe }> = {
  web_search: { label: 'Búsqueda web', icon: Search },
  fetch_url: { label: 'Leer página web', icon: Globe },
  list_directory: { label: 'Listar carpeta', icon: FolderOpen },
  read_file: { label: 'Leer archivo', icon: FileText },
  write_file: { label: 'Escribir archivo', icon: FilePen },
  edit_file: { label: 'Editar archivo', icon: FileDiff },
  run_command: { label: 'Ejecutar comando', icon: Terminal },
  search_files: { label: 'Buscar en archivos', icon: Search },
  update_tasks: { label: 'Lista de tareas', icon: ListChecks },
}

export function toolInfo(name: string) {
  if (TOOL_INFO[name]) return TOOL_INFO[name]
  // Herramientas MCP: mcp_<servidor>__<herramienta>
  const m = name.match(/^mcp_(.+?)__(.+)$/)
  if (m) return { label: `${m[1].replace(/_/g, ' ')} · ${m[2]}`, icon: Plug }
  return { label: name, icon: Plug }
}

/** Resumen de una línea de los argumentos (la consulta, la ruta, el comando…). */
export function inputSummary(input: Record<string, unknown> | undefined): string {
  if (!input) return ''
  for (const key of ['query', 'pattern', 'command', 'path', 'url']) {
    const v = input[key]
    if (typeof v === 'string' && v.trim()) return v
  }
  const first = Object.values(input).find((v) => typeof v === 'string' && v.trim())
  return typeof first === 'string' ? first : ''
}

type Status = 'pending' | 'approval' | 'running' | 'done' | 'error'

/** Nombre corto de un archivo para mostrar (las 2 últimas partes de la ruta). */
const shortPath = (p: string) => p.split(/[\\/]/).filter(Boolean).slice(-2).join('/')

export function ToolCallCard({ call, result, status }: { call: ToolCall; result?: ToolResult; status: Status }) {
  const change = result?.change ?? null
  const [expanded, setExpanded] = useState(!!change)
  const [reverting, setReverting] = useState(false)
  const { error: toastError, success } = useToast()
  const { label, icon: Icon } = toolInfo(call.name)
  const summary = change ? shortPath(change.path) : inputSummary(call.input)
  const stats = useMemo(() => (change ? diffStats(change.before, change.after) : null), [change])

  const undo = async () => {
    if (!result?.messageId || !change) return
    setReverting(true)
    try {
      const msg = await revertFileChange(result.messageId, result.toolCallId)
      const { updateMessage, activeConversationId } = useAppStore.getState()
      if (activeConversationId) updateMessage(activeConversationId, msg.id, { toolResults: msg.toolResults })
      success('Cambio deshecho', shortPath(change.path))
    } catch (err) {
      toastError('No se pudo deshacer', err instanceof Error ? err.message : String(err))
    } finally {
      setReverting(false)
    }
  }

  return (
    <div
      className={cn(
        'rounded-lg border text-sm overflow-hidden',
        status === 'error' ? 'border-danger/30 bg-danger/5' : 'border-border bg-surface'
      )}
    >
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-surface-elevated/60 transition-colors"
        aria-expanded={expanded}
      >
        <Icon className="h-4 w-4 flex-shrink-0 text-accent" />
        <span className="font-medium text-text flex-shrink-0">{label}</span>
        {summary && <span className="text-text-muted truncate font-mono text-xs" title={change?.path}>{summary}</span>}
        <span className="ml-auto flex items-center gap-2 flex-shrink-0">
          {stats && (
            <span className={cn('font-mono text-xs', change?.reverted && 'line-through opacity-60')}>
              {change?.before == null && <span className="text-accent mr-1.5">nuevo</span>}
              <span className="text-success">+{stats.added}</span>{' '}
              <span className="text-danger">−{stats.removed}</span>
            </span>
          )}
          {change?.reverted && <span className="text-xs text-text-muted">deshecho</span>}
          {status === 'running' && (
            <>
              <span className="text-xs text-text-muted">Ejecutando…</span>
              <Loader2 className="h-4 w-4 animate-spin text-accent" />
            </>
          )}
          {status === 'approval' && <span className="text-xs text-warning">Esperando permiso</span>}
          {status === 'done' && <Check className="h-4 w-4 text-success" />}
          {status === 'error' && <X className="h-4 w-4 text-danger" />}
          <ChevronDown className={cn('h-4 w-4 text-text-muted transition-transform', expanded && 'rotate-180')} />
        </span>
      </button>
      {expanded && change && (
        <div className="border-t border-border px-3 py-2 space-y-2">
          <DiffView before={change.before} after={change.after} dimmed={change.reverted} />
          <div className="flex items-center gap-2">
            <span className="text-xs text-text-muted font-mono truncate mr-auto" title={change.path}>{change.path}</span>
            {!change.reverted && result?.messageId && (
              <Button variant="ghost" size="sm" onClick={undo} disabled={reverting}>
                {reverting ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5 mr-1.5" />}
                Deshacer
              </Button>
            )}
          </div>
        </div>
      )}
      {expanded && !change && (
        <div className="border-t border-border px-3 py-2 space-y-2">
          <div>
            <div className="text-xs text-text-muted mb-1">Entrada</div>
            <pre className="m-0 p-2 bg-bg rounded text-xs font-mono overflow-x-auto whitespace-pre-wrap break-all">
              {JSON.stringify(call.input, null, 2)}
            </pre>
          </div>
          {result && (
            <div>
              <div className={cn('text-xs mb-1', result.isError ? 'text-danger' : 'text-text-muted')}>
                {result.isError ? 'Error' : 'Resultado'}
              </div>
              <pre className="m-0 p-2 bg-bg rounded text-xs font-mono overflow-auto max-h-80 whitespace-pre-wrap break-words">
                {result.content}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** Tarjeta para que el usuario permita o deniegue una herramienta. */
export function ToolApprovalCard({ request }: { request: ToolApprovalRequest }) {
  const [busy, setBusy] = useState(false)
  const { icon: Icon } = toolInfo(request.name)
  const answer = async (approved: boolean) => {
    setBusy(true)
    try {
      await respondToolApproval(request.requestId, approved)
    } finally {
      useAppStore.getState().setToolApproval(null)
      setBusy(false)
    }
  }

  const input = request.input ?? {}
  const command = typeof input.command === 'string' ? input.command : null
  const path = typeof input.path === 'string' ? input.path : null
  const content = typeof input.content === 'string' ? input.content : null
  const isEdit = request.name === 'edit_file' && typeof input.old_string === 'string'

  return (
    <div
      className={cn(
        'mx-4 rounded-xl border p-4 space-y-3 shadow-lg',
        request.dangerous ? 'border-warning/40 bg-warning/5' : 'border-accent/30 bg-accent/5'
      )}
      role="alertdialog"
      aria-label="Permiso para usar una herramienta"
    >
      <div className="flex items-center gap-2">
        {request.dangerous
          ? <ShieldAlert className="h-5 w-5 text-warning" />
          : <ShieldQuestion className="h-5 w-5 text-accent" />}
        <span className="font-medium text-text">Kairos quiere usar: {request.label}</span>
        <Icon className="h-4 w-4 text-text-muted ml-auto" />
      </div>

      {command && (
        <pre className="m-0 p-3 bg-bg rounded-lg text-sm font-mono whitespace-pre-wrap break-all text-text">$ {command}</pre>
      )}
      {path && !command && (
        <div className="text-sm font-mono text-text break-all">{path}</div>
      )}
      {isEdit && (
        <DiffView before={String(input.old_string)} after={String(input.new_string ?? '')} maxHeight="max-h-64" />
      )}
      {content !== null && (
        <pre className="m-0 p-3 bg-bg rounded-lg text-xs font-mono whitespace-pre-wrap break-words max-h-48 overflow-auto text-text-muted">
          {content.length > 3000 ? content.slice(0, 3000) + '\n…' : content}
        </pre>
      )}
      {!command && !path && (
        <pre className="m-0 p-3 bg-bg rounded-lg text-xs font-mono whitespace-pre-wrap break-all max-h-48 overflow-auto text-text-muted">
          {JSON.stringify(input, null, 2)}
        </pre>
      )}

      <div className="flex items-center gap-2 justify-end">
        <span className="text-xs text-text-muted mr-auto">
          Puedes cambiar cuándo se pregunta en Configuración → Herramientas
        </span>
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => answer(false)}>
          Denegar
        </Button>
        <Button variant="primary" size="sm" disabled={busy} onClick={() => answer(true)} autoFocus>
          Permitir
        </Button>
      </div>
    </div>
  )
}
