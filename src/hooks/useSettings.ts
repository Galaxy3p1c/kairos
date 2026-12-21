import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { getSettings, updateSettings } from '../utils/tauri'
import type { Settings, SettingsUpdate } from '../types'
import { useAppStore } from '../stores/appStore'
import { useEffect } from 'react'

// Importar funciones de Tauri
import {
  minimizeWindow,
  maximizeWindow,
  closeWindow,
  showWindow,
  hideWindow,
  isWindowMaximized,
  registerGlobalHotkey,
  unregisterGlobalHotkey,
  checkForUpdates,
  installUpdate,
} from '../utils/tauri'

/** Topes de contexto que puede elegir el usuario (0 = todo el del modelo). */
export const CONTEXT_LIMITS = [
  { value: 0, label: 'Todo el del modelo' },
  { value: 16000, label: '16k tokens' },
  { value: 32000, label: '32k tokens' },
  { value: 64000, label: '64k tokens' },
  { value: 100000, label: '100k tokens' },
  { value: 200000, label: '200k tokens' },
  { value: 500000, label: '500k tokens' },
]

/** Tokens a los que se compacta sola la conversación (0 = usar un porcentaje). */
export const AUTOCOMPACT_TOKENS = [
  { value: 50000, label: '50k tokens' },
  { value: 100000, label: '100k tokens' },
  { value: 150000, label: '150k tokens' },
  { value: 175000, label: '175k tokens (recomendado)' },
  { value: 250000, label: '250k tokens' },
  { value: 400000, label: '400k tokens' },
  { value: 0, label: 'Un porcentaje del límite' },
]

/** Ancho máximo del chat según el ajuste. */
export const CHAT_WIDTHS: Record<string, string> = { narrow: '40rem', normal: '48rem', wide: '72rem' }

/** Hook para configuración de la app */
export function useSettings() {
  const { settings, setSettings, updateSettings: updateSettingsStore } = useAppStore()
  const queryClient = useQueryClient()

  const query = useQuery({
    queryKey: ['settings'],
    queryFn: getSettings,
    placeholderData: settings,
    staleTime: Infinity,
  })

  useEffect(() => {
    if (query.data && !query.isPlaceholderData) setSettings(query.data)
  }, [query.data, query.isPlaceholderData, setSettings])

  // Aplicar tema al documento
  useEffect(() => {
    if (query.data) {
      const theme = query.data.theme
      const next = theme === 'system'
        ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
        : theme
      applyTheme(next)
      // Tamaño de letra y ancho del chat
      const root = document.documentElement.style
      root.setProperty('--chat-font-size', `${query.data.fontSize || 15}px`)
      root.setProperty('--chat-max-width', CHAT_WIDTHS[query.data.chatWidth] ?? CHAT_WIDTHS.normal)
      // Aplicar color de acento
      document.documentElement.style.setProperty('--color-accent', hexToChannels(query.data.accentColor))
      // Calcular hover color (más claro)
      const hex = query.data.accentColor.replace('#', '')
      const r = parseInt(hex.slice(0, 2), 16)
      const g = parseInt(hex.slice(2, 4), 16)
      const b = parseInt(hex.slice(4, 6), 16)
      const lighterR = Math.min(255, r + 30)
      const lighterG = Math.min(255, g + 30)
      const lighterB = Math.min(255, b + 30)
      document.documentElement.style.setProperty(
        '--color-accent-hover',
        `${lighterR} ${lighterG} ${lighterB}`
      )
    }
  }, [query.data])

  const updateMutation = useMutation({
    mutationFn: (updates: SettingsUpdate) => updateSettings(updates),
    onSuccess: (newSettings) => {
      updateSettingsStore(newSettings)
      queryClient.invalidateQueries({ queryKey: ['settings'] })
      // El contexto (umbral de compactado, modo ahorro) y el gasto dependen de los ajustes.
      queryClient.invalidateQueries({ queryKey: ['context'] })
      queryClient.invalidateQueries({ queryKey: ['usage'] })
    },
  })

  return {
    settings: query.data || settings,
    isLoading: query.isLoading,
    error: query.error,
    updateSettings: updateMutation.mutateAsync,
    isUpdating: updateMutation.isPending,
  }
}

/** Hook para acciones de ventana */
export function useWindowControls() {
  return {
    minimize: minimizeWindow,
    maximize: maximizeWindow,
    close: closeWindow,
    show: showWindow,
    hide: hideWindow,
    isMaximized: isWindowMaximized,
  }
}

/** Hook para atajos globales */
export function useGlobalHotkeys() {
  return {
    register: registerGlobalHotkey,
    unregister: unregisterGlobalHotkey,
  }
}

/** Hook para actualizaciones */
export function useUpdater() {
  return {
    check: checkForUpdates,
    install: installUpdate,
  }
}
/** '#00d4aa' -> '0 212 170' (formato que usan los tokens de color de Tailwind). */
function hexToChannels(hex: string): string {
  const h = hex.replace('#', '')
  return `${parseInt(h.slice(0, 2), 16)} ${parseInt(h.slice(2, 4), 16)} ${parseInt(h.slice(4, 6), 16)}`
}

/** Último sitio donde se pulsó: el cambio de tema se abre en círculo desde ahí. */
let lastPointer: { x: number; y: number } | null = null
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => { lastPointer = { x: e.clientX, y: e.clientY } }, { capture: true, passive: true })
}

/**
 * Cambia el tema. Si ya había uno y el sistema lo permite, el nuevo se revela con un
 * círculo que crece desde donde se pulsó (View Transitions); si no, cambia sin más.
 */
function applyTheme(next: string) {
  const root = document.documentElement
  const current = root.getAttribute('data-theme')
  if (current === next) return
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } }
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (!current || !doc.startViewTransition || reduced) {
    root.setAttribute('data-theme', next)
    return
  }
  const { x, y } = lastPointer ?? { x: window.innerWidth / 2, y: window.innerHeight / 2 }
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))
  const transition = doc.startViewTransition(() => root.setAttribute('data-theme', next))
  transition.ready
    .then(() => {
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 520, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', pseudoElement: '::view-transition-new(root)' }
      )
    })
    .catch(() => {})
}
