import { toolInfo } from './ToolCalls'
import { useToolInputStore } from '../../stores/toolInputStore'

/** «850 caracteres», «3,2 k caracteres». */
const formatChars = (n: number) =>
  n < 1000 ? `${n} caracteres` : `${(n / 1000).toLocaleString('es', { maximumFractionDigits: 1 })} k caracteres`

function labelFor(name: string, path: string | null) {
  if (name === 'write_file' || name === 'edit_file') {
    return `Escribiendo ${path?.split(/[\\/]/).filter(Boolean).pop() ?? 'archivo'}…`
  }
  if (name === 'run_command') return 'Preparando comando…'
  const { label } = toolInfo(name)
  // Las etiquetas propias empiezan en mayúscula; los nombres MCP se dejan tal cual.
  return `Preparando ${name.startsWith('mcp_') ? label : label.charAt(0).toLowerCase() + label.slice(1)}…`
}

/** Qué está generando el modelo para una herramienta, con lo que lleva escrito. */
export function ToolInputStatus({ conversationId }: { conversationId: string }) {
  const input = useToolInputStore((s) => (s.input?.conversationId === conversationId ? s.input : null))
  if (!input) return null
  const writes = input.name === 'write_file' || input.name === 'edit_file'
  return (
    <div className="not-prose flex min-w-0 items-center gap-2 py-1 text-sm" title={input.path ?? undefined}>
      <span className="thinking-dots flex items-center gap-[3px]" aria-hidden="true">
        <span /><span /><span />
      </span>
      <span className="shimmer-text truncate font-medium" role="status">{labelFor(input.name, input.path)}</span>
      {/* El contador cambia sin parar: no se anuncia. */}
      {writes && input.chars > 0 && (
        <span className="flex-shrink-0 text-xs tabular-nums text-text-muted" aria-hidden="true">{formatChars(input.chars)}</span>
      )}
    </div>
  )
}
