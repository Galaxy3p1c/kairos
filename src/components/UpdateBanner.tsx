import { useEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { Download, Loader2, X } from 'lucide-react'
import { useAppStore } from '../stores/appStore'
import { checkForUpdates, installUpdate } from '../utils/tauri'
import { useToast } from './ui/Toast'
import { Button } from './ui'

const FIRST_CHECK_MS = 5_000
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000

/**
 * Busca versiones nuevas en GitHub (al abrir y cada 6 horas si está activado en
 * Configuración, o a mano con el evento `kairos:check-updates`) y ofrece instalarla.
 */
export function UpdateBanner() {
  const autoUpdate = useAppStore((s) => s.settings.autoUpdate)
  const [update, setUpdate] = useState<{ version: string; notes?: string } | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [installing, setInstalling] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const { success, error } = useToast()
  const checking = useRef(false)

  const check = async (manual: boolean) => {
    if (checking.current) return
    checking.current = true
    try {
      const info = await checkForUpdates()
      if (info.available && info.version) {
        setUpdate({ version: info.version, notes: info.notes ?? undefined })
        if (manual) setDismissed(null)
      } else if (manual) {
        success('Kairos está al día', 'Tienes la última versión')
      }
    } catch (err) {
      if (manual) error('No se pudo buscar actualizaciones', typeof err === 'string' ? err : String(err))
    } finally {
      checking.current = false
    }
  }

  useEffect(() => {
    if (!autoUpdate) return
    const first = setTimeout(() => check(false), FIRST_CHECK_MS)
    const every = setInterval(() => check(false), CHECK_EVERY_MS)
    return () => {
      clearTimeout(first)
      clearInterval(every)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoUpdate])

  useEffect(() => {
    const manual = () => check(true)
    window.addEventListener('kairos:check-updates', manual)
    let unlisten: Promise<() => void> | null = null
    try {
      unlisten = listen<{ downloaded: number; total?: number | null }>('update-progress', ({ payload }) => {
        if (payload.total) setProgress(Math.min(100, Math.round((payload.downloaded / payload.total) * 100)))
      })
    } catch {
      /* fuera de Tauri */
    }
    return () => {
      window.removeEventListener('kairos:check-updates', manual)
      unlisten?.then((u) => u()).catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const install = async () => {
    setInstalling(true)
    setProgress(null)
    try {
      await installUpdate() // si va bien, Kairos se reinicia
    } catch (err) {
      setInstalling(false)
      error('No se pudo actualizar', typeof err === 'string' ? err : String(err))
    }
  }

  if (!update || dismissed === update.version) return null
  const notes = update.notes?.replace(/[#>*`|]/g, '').replace(/\s+/g, ' ').trim()

  return (
    <div
      className="fixed bottom-24 right-5 z-50 w-80 rounded-xl border border-accent/40 bg-surface-elevated shadow-2xl p-4 animate-in"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-start gap-3">
        <div className="h-9 w-9 flex-shrink-0 rounded-lg bg-accent/15 text-accent flex items-center justify-center">
          <Download className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-medium text-text">Kairos {update.version} disponible</p>
          <p className="text-xs text-text-muted mt-0.5 line-clamp-2">
            {installing
              ? progress !== null ? `Descargando… ${progress} %` : 'Descargando…'
              : notes || 'Hay una versión nueva con mejoras y arreglos.'}
          </p>
        </div>
        {!installing && (
          <button
            onClick={() => setDismissed(update.version)}
            className="p-1 -m-1 rounded text-text-muted hover:text-text"
            aria-label="Más tarde"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      {installing && progress !== null && (
        <div className="mt-3 h-1.5 rounded-full bg-border-input overflow-hidden">
          <div className="h-full bg-accent transition-[width] duration-300" style={{ width: `${progress}%` }} />
        </div>
      )}
      <div className="flex justify-end gap-2 mt-3">
        {!installing && (
          <Button variant="ghost" size="sm" onClick={() => setDismissed(update.version)}>
            Más tarde
          </Button>
        )}
        <Button variant="primary" size="sm" onClick={install} disabled={installing}>
          {installing && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
          {installing ? 'Instalando…' : 'Actualizar y reiniciar'}
        </Button>
      </div>
    </div>
  )
}
