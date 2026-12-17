import { useMemo } from 'react'
import { cn } from '../../utils/helpers'

type Line = { kind: 'same' | 'add' | 'del'; text: string; oldNo?: number; newNo?: number }
type Row = Line | { kind: 'gap'; hidden: number }

const CONTEXT = 3
/** Límite de celdas para el LCS; por encima se muestra «todo quitado / todo añadido». */
const MAX_CELLS = 4_000_000

const splitLines = (text: string) => {
  if (text === '') return []
  const lines = text.split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** Diff por líneas: recorta lo común al principio y al final y aplica LCS al resto. */
export function diffLines(before: string, after: string): Line[] {
  const a = splitLines(before)
  const b = splitLines(after)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }

  const out: Line[] = []
  for (let i = 0; i < start; i++) out.push({ kind: 'same', text: a[i], oldNo: i + 1, newNo: i + 1 })

  const midA = a.slice(start, endA)
  const midB = b.slice(start, endB)
  const n = midA.length
  const m = midB.length
  if (n * m > MAX_CELLS) {
    midA.forEach((t, i) => out.push({ kind: 'del', text: t, oldNo: start + i + 1 }))
    midB.forEach((t, j) => out.push({ kind: 'add', text: t, newNo: start + j + 1 }))
  } else {
    // dp[i][j] = longitud del LCS de midA[i:] y midB[j:]
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = midA[i] === midB[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
      }
    }
    let i = 0
    let j = 0
    while (i < n || j < m) {
      if (i < n && j < m && midA[i] === midB[j]) {
        out.push({ kind: 'same', text: midA[i], oldNo: start + i + 1, newNo: start + j + 1 })
        i++
        j++
      } else if (i < n && (j === m || dp[i + 1][j] >= dp[i][j + 1])) {
        // Primero lo quitado y luego lo añadido, como en git diff
        out.push({ kind: 'del', text: midA[i], oldNo: start + i + 1 })
        i++
      } else {
        out.push({ kind: 'add', text: midB[j], newNo: start + j + 1 })
        j++
      }
    }
  }

  const offset = endB - endA
  for (let i = endA; i < a.length; i++) out.push({ kind: 'same', text: a[i], oldNo: i + 1, newNo: i + 1 + offset })
  return out
}

/** Solo los cambios con unas líneas de contexto; lo demás se resume en «N líneas sin cambios». */
function withContext(lines: Line[]): Row[] {
  const keep = new Array(lines.length).fill(false)
  lines.forEach((l, i) => {
    if (l.kind === 'same') return
    for (let k = Math.max(0, i - CONTEXT); k <= Math.min(lines.length - 1, i + CONTEXT); k++) keep[k] = true
  })
  const rows: Row[] = []
  let hidden = 0
  lines.forEach((l, i) => {
    if (keep[i]) {
      if (hidden) rows.push({ kind: 'gap', hidden })
      hidden = 0
      rows.push(l)
    } else hidden++
  })
  if (hidden) rows.push({ kind: 'gap', hidden })
  return rows
}

export function diffStats(before: string | null | undefined, after: string) {
  const lines = diffLines(before ?? '', after)
  return {
    added: lines.filter((l) => l.kind === 'add').length,
    removed: lines.filter((l) => l.kind === 'del').length,
  }
}

/** Diff unificado de dos textos. */
export function DiffView({
  before,
  after,
  className,
  maxHeight = 'max-h-96',
  dimmed,
}: {
  before: string | null | undefined
  after: string
  className?: string
  maxHeight?: string
  dimmed?: boolean
}) {
  const rows = useMemo(() => withContext(diffLines(before ?? '', after)), [before, after])

  if (rows.length === 0) {
    return <div className={cn('text-xs text-text-muted px-2 py-1.5', className)}>Sin cambios</div>
  }

  return (
    <div className={cn('rounded-md border border-border bg-bg overflow-auto font-mono text-xs leading-5', maxHeight, dimmed && 'opacity-50', className)}>
      <table className="w-full border-collapse">
        <tbody>
          {rows.map((r, i) =>
            r.kind === 'gap' ? (
              <tr key={i} className="bg-surface/60 text-text-muted">
                <td colSpan={3} className="px-3 py-0.5 text-[11px] select-none">
                  ⋯ {r.hidden} {r.hidden === 1 ? 'línea sin cambios' : 'líneas sin cambios'}
                </td>
              </tr>
            ) : (
              <tr
                key={i}
                className={cn(
                  r.kind === 'add' && 'bg-success/10',
                  r.kind === 'del' && 'bg-danger/10'
                )}
              >
                <td className="w-10 pr-2 text-right text-text-muted/60 select-none align-top tabular-nums">
                  {r.kind === 'add' ? '' : r.oldNo}
                </td>
                <td
                  className={cn(
                    'w-4 text-center select-none align-top',
                    r.kind === 'add' ? 'text-success' : r.kind === 'del' ? 'text-danger' : 'text-text-muted/40'
                  )}
                >
                  {r.kind === 'add' ? '+' : r.kind === 'del' ? '−' : ''}
                </td>
                <td
                  className={cn(
                    'pr-3 whitespace-pre-wrap break-all',
                    r.kind === 'add' ? 'text-success' : r.kind === 'del' ? 'text-danger' : 'text-text-muted'
                  )}
                >
                  {r.text || ' '}
                </td>
              </tr>
            )
          )}
        </tbody>
      </table>
    </div>
  )
}
