import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/utils/helpers'
import {
  Layout, Palette, Key, Server, Keyboard, Bell, Trash2,
  Moon, Sun, Monitor, Check, ChevronRight, Download, Upload,
  Brain, Zap, Globe, Settings, RefreshCw, Edit2, CheckCircle, X, Wrench,
} from 'lucide-react'
import { SHORTCUTS } from '../hooks/useShortcuts'
import { CONTEXT_LIMITS, AUTOCOMPACT_TOKENS } from '../hooks/useSettings'
import { Button, Input, Select, Modal } from '@/components/ui'
import { goBack, returnView } from '../utils/navigation'
import { useAppStore } from '@/stores/appStore'
import { useProviders } from '@/hooks'
import { useSettings } from '@/hooks'
import { ToolsSettings } from './settings/ToolsSettings'
import { ProfileSettings } from './settings/ProfileSettings'
import { UserRound } from 'lucide-react'
import { useToast } from '@/components/ui/Toast'

import { PROVIDER_CONFIGS, type ProviderType } from '@/types'

const tabs = [
  { id: 'profile', label: 'Perfil', icon: UserRound },
  { id: 'general', label: 'General', icon: Layout },
  { id: 'appearance', label: 'Apariencia', icon: Palette },
  { id: 'providers', label: 'Proveedores', icon: Key },
  { id: 'tools', label: 'Herramientas', icon: Wrench },
  { id: 'shortcuts', label: 'Atajos', icon: Keyboard },
  { id: 'advanced', label: 'Avanzado', icon: Trash2 },
]

export function SettingsPage() {
  const { settingsTab } = useAppStore()
  const backView = useAppStore(returnView)
  const { settings, updateSettings } = useSettings()
  const { providers, addProvider, updateProvider, deleteProvider, testConnection, fetchModels } = useProviders()
  const { success, error } = useToast()

  const [activeTab, setActiveTab] = useState(settingsTab)
  // Posición del fondo deslizante de la pestaña activa.
  const navRef = useRef<HTMLElement>(null)
  const [pill, setPill] = useState<{ top: number; height: number } | null>(null)
  useLayoutEffect(() => {
    const el = navRef.current?.querySelector<HTMLElement>(`[data-tab="${activeTab}"]`)
    if (el) setPill({ top: el.offsetTop, height: el.offsetHeight })
  }, [activeTab])
  useEffect(() => setActiveTab(settingsTab), [settingsTab])
  const [showAddProvider, setShowAddProvider] = useState(false)
  const [editingProvider, setEditingProvider] = useState<string | null>(null)
  const [editForm, setEditForm] = useState({ name: '', apiKey: '', baseUrl: '' })
  const startEditing = (p: { id: string; name: string; baseUrl?: string }) => {
    setEditForm({ name: p.name, apiKey: '', baseUrl: p.baseUrl ?? '' })
    setEditingProvider(p.id)
  }
  const saveEditing = async (id: string, type: ProviderType) => {
    if (!editForm.name.trim()) return error('Nombre requerido')
    if (type === 'custom' && !editForm.baseUrl.trim()) return error('Base URL requerida')
    try {
      await updateProvider({
        id,
        updates: { name: editForm.name.trim(), baseUrl: editForm.baseUrl.trim(), ...(editForm.apiKey.trim() ? { apiKey: editForm.apiKey.trim() } : {}) },
      })
      success('Proveedor actualizado', editForm.name)
      setEditingProvider(null)
    } catch (err) {
      error('No se pudo guardar', err instanceof Error ? err.message : String(err))
    }
  }
  const [newProviderForm, setNewProviderForm] = useState({
    type: 'anthropic' as ProviderType,
    name: '',
    apiKey: '',
    baseUrl: '',
  })
  const handleSaveProvider = async () => {
    if (!newProviderForm.name.trim()) {
      error('Nombre requerido')
      return
    }
    if (PROVIDER_CONFIGS[newProviderForm.type].requiresApiKey && !newProviderForm.apiKey.trim()) {
      error('API Key requerida')
      return
    }
    if (newProviderForm.type === 'custom' && !newProviderForm.baseUrl.trim()) {
      error('Base URL requerida', 'Por ejemplo: https://mi-servidor.com/v1')
      return
    }

    try {
      const provider = await addProvider({
        name: newProviderForm.name,
        type: newProviderForm.type,
        apiKey: newProviderForm.apiKey || undefined,
        baseUrl: newProviderForm.baseUrl || undefined,
      })
      success('Proveedor agregado', newProviderForm.name)
      setShowAddProvider(false)
      setNewProviderForm({ type: 'anthropic', name: '', apiKey: '', baseUrl: '' })
    } catch (err) {
      error('Error', err instanceof Error ? err.message : 'No se pudo agregar')
    }
  }

  const handleDeleteProvider = async (id: string) => {
    try {
      await deleteProvider(id)
      success('Eliminado', 'Proveedor eliminado')
    } catch (err) {
      error('Error', err instanceof Error ? err.message : 'No se pudo eliminar')
    }
  }

  const handleTestProvider = async (id: string) => {
    try {
      const result = await testConnection(id)
      if (result.success) {
        success('Éxito', result.message)
        if (result.models) {
          // Actualizar modelos
        }
      } else {
        error('Error', result.message)
      }
    } catch (err) {
      error('Error', err instanceof Error ? err.message : 'Error de conexión')
    }
  }

  const renderGeneral = () => (
    <div className="space-y-6 max-w-2xl">
      <section>
        <h3 className="font-medium text-text mb-4 flex items-center gap-2">
          <Layout className="h-5 w-5" />
          General
        </h3>
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-text mb-2">Idioma</label>
            <Select
              value={settings.language}
              onChange={(e) => updateSettings({ language: e.target.value })}
              options={[
                { value: 'es', label: 'Español' },
                { value: 'en', label: 'English' },
              ]}
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text">Iniciar minimizado</p>
              <p className="text-sm text-text-muted">La app se abre en la bandeja del sistema</p>
            </div>
            <Switch
              checked={settings.startMinimized}
              onChange={(checked) => updateSettings({ startMinimized: checked })}
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text">Avisar cuando Kairos termine</p>
              <p className="text-sm text-text-muted">Notificación del sistema si estás en otra app mientras responde o pide permiso</p>
            </div>
            <Switch
              checked={settings.notifyOnDone ?? true}
              onChange={(checked) => updateSettings({ notifyOnDone: checked })}
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text">Compactar automáticamente</p>
              <p className="text-sm text-text-muted">
                {(settings.autocompactTokens ?? 175000) > 0
                  ? `Al llegar a ${((settings.autocompactTokens ?? 175000) / 1000).toLocaleString('es')}k tokens, Kairos resume lo anterior y sigue (como /compact)`
                  : `Al llegar al ${settings.autocompactPercent ?? 88} % del contexto, Kairos resume lo anterior y sigue (como /compact)`}
              </p>
            </div>
            <Switch
              checked={settings.autoCompact ?? true}
              onChange={(checked) => updateSettings({ autoCompact: checked })}
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="font-medium text-text">Límite de contexto</p>
              <p className="text-sm text-text-muted">Cuánto historial puede ocupar cada conversación. Menos contexto gasta menos tokens; nunca pasa del máximo del modelo</p>
            </div>
            <select
              value={settings.contextLimit ?? 0}
              onChange={(e) => updateSettings({ contextLimit: Number(e.target.value) })}
              className="rounded-lg border border-border-input bg-surface px-3 py-1.5 text-sm text-text"
            >
              {CONTEXT_LIMITS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="font-medium text-text">Compactar al llegar a</p>
              <p className="text-sm text-text-muted">Tokens de la conversación a los que Kairos la resume (175 000 de 200 000 por defecto). En modelos con menos contexto, al 87,5 % de su contexto</p>
            </div>
            <select
              value={settings.autocompactTokens ?? 175000}
              disabled={!(settings.autoCompact ?? true)}
              onChange={(e) => updateSettings({ autocompactTokens: Number(e.target.value) })}
              className="rounded-lg border border-border-input bg-surface px-3 py-1.5 text-sm text-text disabled:opacity-40"
            >
              {AUTOCOMPACT_TOKENS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          {(settings.autocompactTokens ?? 175000) === 0 && (
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="font-medium text-text">Compactar al llegar al</p>
                <p className="text-sm text-text-muted">Porcentaje del límite de contexto en el que Kairos resume la conversación</p>
              </div>
              <div className="flex items-center gap-3 flex-shrink-0">
                <input
                  type="range"
                  min={50}
                  max={95}
                  step={1}
                  value={settings.autocompactPercent ?? 88}
                  disabled={!(settings.autoCompact ?? true)}
                  onChange={(e) => updateSettings({ autocompactPercent: Number(e.target.value) })}
                  className="w-32 accent-accent disabled:opacity-40"
                  aria-label="Porcentaje para compactar"
                />
                <span className="w-10 text-right text-sm tabular-nums text-text">{settings.autocompactPercent ?? 88} %</span>
              </div>
            </div>
          )}
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="font-medium text-text">Estilo de respuesta <span className="ml-1 rounded-full bg-surface px-2 py-0.5 text-[11px] font-normal text-text-muted">Kairos Chat</span></p>
              <p className="text-sm text-text-muted">Cómo te contesta Kairos en el chat. En Kairos Code las respuestas ya son directas; allí el ahorro de tokens lo decide el modo ahorro</p>
            </div>
            <select
              value={settings.responseStyle ?? 'normal'}
              onChange={(e) => updateSettings({ responseStyle: e.target.value as 'normal' })}
              className="rounded-lg border border-border-input bg-surface px-3 py-1.5 text-sm text-text"
            >
              <option value="normal">Normal</option>
              <option value="conciso">Conciso</option>
              <option value="explicativo">Explicativo</option>
              <option value="formal">Formal</option>
            </select>
          </div>
          <div className="rounded-xl border border-accent/30 bg-accent/5 p-4 space-y-2">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="font-medium text-text">Modo ahorro <span className="ml-1 rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-normal text-accent">Kairos Code</span></p>
                <p className="text-sm text-text-muted">Gasta los mínimos tokens posibles mientras trabaja en tu proyecto, sin perder calidad. No afecta al chat</p>
              </div>
              <Switch
                checked={settings.savingMode ?? false}
                onChange={(checked) => updateSettings({ savingMode: checked })}
              />
            </div>
            <ul className="text-xs text-text-muted leading-relaxed list-disc pl-4 space-y-0.5">
              <li>Respuestas al grano, estilo «caveman»: sin saludos ni relleno; el código, los comandos y los errores, intactos.</li>
              <li>Los resultados de herramientas de turnos anteriores se pliegan (principio y errores) y las salidas muy largas se recortan.</li>
              <li>Lee solo lo necesario y no repite lecturas; sin la llamada extra para poner título a los chats.</li>
              <li>Resúmenes de compactación más densos.</li>
            </ul>
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text">Buscar actualizaciones</p>
              <p className="text-sm text-text-muted">Al abrir Kairos y cada 6 horas; te avisa antes de instalar nada</p>
            </div>
            <div className="flex items-center gap-3">
              <Button variant="secondary" size="sm" onClick={() => window.dispatchEvent(new Event('kairos:check-updates'))}>
                Buscar ahora
              </Button>
              <Switch
                checked={settings.autoUpdate}
                onChange={(checked) => updateSettings({ autoUpdate: checked })}
              />
            </div>
          </div>
        </div>
      </section>

      <section>
        <h3 className="font-medium text-text mb-4 flex items-center gap-2">
          <Download className="h-5 w-5" />
          Datos
        </h3>
        <div className="flex gap-3">
          <Button variant="secondary" onClick={() => { /* export data */ }}>
            <Download className="h-4 w-4 mr-2" />
            Exportar datos
          </Button>
          <Button variant="secondary" onClick={() => { /* import data */ }}>
            <Upload className="h-4 w-4 mr-2" />
            Importar datos
          </Button>
        </div>
      </section>
    </div>
  )

  const renderAppearance = () => (
    <div className="space-y-6 max-w-2xl">
      <section>
        <h3 className="font-medium text-text mb-4 flex items-center gap-2">
          <Palette className="h-5 w-5" />
          Tema
        </h3>
        <div className="grid grid-cols-3 gap-3">
          {[
            { value: 'dark', label: 'Oscuro', icon: Moon },
            { value: 'light', label: 'Claro', icon: Sun },
            { value: 'system', label: 'Sistema', icon: Monitor },
          ].map((theme) => (
            <button
              key={theme.value}
              onClick={() => updateSettings({ theme: theme.value as any })}
              className={cn(
                'p-4 rounded-lg border-2 transition-all flex flex-col items-center gap-2',
                settings.theme === theme.value
                  ? 'border-accent bg-accent/10'
                  : 'border-border hover:border-accent/50 hover:bg-surface'
              )}
            >
              <theme.icon className="h-6 w-6" />
              <span className="font-medium text-sm">{theme.label}</span>
            </button>
          ))}
        </div>
      </section>

      <section>
        <h3 className="font-medium text-text mb-4 flex items-center gap-2">
          <Palette className="h-5 w-5" />
          Color de acento
        </h3>
        <div className="flex flex-wrap gap-2">
          {['#00d4aa', '#3b82f6', '#8b5cf6', '#ec4899', '#f59e0b', '#ef4444', '#10b981', '#06b6d4'].map((color) => (
            <button
              key={color}
              onClick={() => updateSettings({ accentColor: color })}
              className={cn(
                'w-10 h-10 rounded-lg border-2 transition-all',
                settings.accentColor === color ? 'border-accent scale-110' : 'border-transparent hover:border-border'
              )}
              style={{ backgroundColor: color }}
              aria-label={color}
            />
          ))}
        </div>
      </section>

      <section>
        <h3 className="font-medium text-text mb-4 flex items-center gap-2">
          <Layout className="h-5 w-5" />
          Editor
        </h3>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text">Números de línea</p>
              <p className="text-sm text-text-muted">Mostrar numeración en bloques de código</p>
            </div>
            <Switch
              checked={settings.showLineNumbers}
              onChange={(checked) => updateSettings({ showLineNumbers: checked })}
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text">Ajuste de línea</p>
              <p className="text-sm text-text-muted">Ajustar líneas largas automáticamente</p>
            </div>
            <Switch
              checked={settings.wordWrap}
              onChange={(checked) => updateSettings({ wordWrap: checked })}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-text mb-2">Tamaño de letra del chat: {settings.fontSize}px</label>
            <input
              type="range"
              min="12"
              max="20"
              value={settings.fontSize}
              onChange={(e) => updateSettings({ fontSize: Number(e.target.value) })}
              className="w-full h-2 bg-surface border border-border-input rounded-lg appearance-none accent-accent"
            />
          </div>
          <div>
            <p className="block text-sm font-medium text-text mb-2">Ancho del chat</p>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Ancho del chat">
              {([['narrow', 'Estrecho'], ['normal', 'Normal'], ['wide', 'Ancho']] as const).map(([value, label]) => (
                <button
                  key={value}
                  role="radio"
                  aria-checked={(settings.chatWidth ?? 'normal') === value}
                  onClick={() => updateSettings({ chatWidth: value })}
                  className={cn(
                    'px-3 py-2 rounded-lg border text-sm transition-colors',
                    (settings.chatWidth ?? 'normal') === value
                      ? 'border-accent bg-accent/10 text-accent'
                      : 'border-border text-text-muted hover:text-text hover:border-accent/50'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-text">Modo compacto</p>
              <p className="text-sm text-text-muted">Reducir espaciado en la interfaz</p>
            </div>
            <Switch
              checked={settings.compactMode}
              onChange={(checked) => updateSettings({ compactMode: checked })}
            />
          </div>
        </div>
      </section>
    </div>
  )

  const renderProviders = () => (
    <div className="space-y-6 max-w-3xl">
      <div className="flex items-center justify-between">
        <h3 className="font-medium text-text flex items-center gap-2">
          <Key className="h-5 w-5" />
          Proveedores de IA
        </h3>
        <Button onClick={() => setShowAddProvider(true)}>
          <ChevronRight className="h-4 w-4 mr-2" />
          Agregar proveedor
        </Button>
      </div>

      {providers.length === 0 ? (
        <div className="text-center py-12 text-text-muted border border-border rounded-lg">
          <Key className="h-12 w-12 mx-auto mb-4 opacity-50" />
          <p className="text-lg">No hay proveedores configurados</p>
          <p className="text-sm mt-1">Agrega tu primer proveedor para empezar a chatear</p>
        </div>
      ) : (
        <div className="space-y-3">
          {providers.map((provider) => {
            const config = PROVIDER_CONFIGS[provider.type]
            return (
              <div key={provider.id}>
              <div
                className={cn(
                  'p-4 rounded-lg border transition-all flex items-center gap-4',
                  editingProvider === provider.id ? 'border-accent bg-accent/5' : 'border-border hover:border-accent/50'
                )}
              >
                <div className="p-2 rounded-lg bg-surface flex-shrink-0">
                  {config.name === 'Anthropic' && <Brain className="h-5 w-5" />}
                  {config.name === 'OpenAI' && <Zap className="h-5 w-5" />}
                  {config.name === 'Google (Gemini)' && <Globe className="h-5 w-5" />}
                  {config.name === 'OpenRouter' && <Globe className="h-5 w-5" />}
                  {config.name === 'Ollama (Local)' && <Server className="h-5 w-5" />}
                  {config.name === 'Personalizado (OpenAI-compatible)' && <Settings className="h-5 w-5" />}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-text truncate">{provider.name}</p>
                  <p className="text-sm text-text-muted">{config.name} • {provider.enabled ? 'Activo' : 'Inactivo'}</p>
                </div>
                {editingProvider === provider.id ? (
                  <div className="flex items-center gap-2">
                    <Button variant="secondary" size="sm" onClick={() => { updateProvider({ id: provider.id, updates: { enabled: !provider.enabled } }); setEditingProvider(null) }}>
                      {provider.enabled ? 'Desactivar' : 'Activar'}
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => setEditingProvider(null)}>
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <Button variant="ghost" size="icon" onClick={() => handleTestProvider(provider.id)} title="Probar conexión">
                      <RefreshCw className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => startEditing(provider)} title="Editar">
                      <Edit2 className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => handleDeleteProvider(provider.id)} title="Eliminar" className="text-danger hover:text-danger">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>
              {editingProvider === provider.id && (
                <div className="mt-2 p-4 rounded-lg border border-border bg-surface space-y-3 animate-in">
                  <Input
                    label="Nombre"
                    value={editForm.name}
                    onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  />
                  <Input
                    label={config.requiresApiKey ? 'API Key' : 'API Key (opcional)'}
                    type="password"
                    value={editForm.apiKey}
                    onChange={(e) => setEditForm({ ...editForm, apiKey: e.target.value })}
                    placeholder="Déjala vacía para mantener la que tienes"
                    autoComplete="off"
                  />
                  <Input
                    label={provider.type === 'custom' ? 'Base URL' : 'Base URL (opcional)'}
                    value={editForm.baseUrl}
                    onChange={(e) => setEditForm({ ...editForm, baseUrl: e.target.value })}
                    placeholder={config.defaultBaseUrl || 'https://mi-servidor.com/v1'}
                  />
                  <div className="flex justify-end gap-2">
                    <Button variant="secondary" size="sm" onClick={() => setEditingProvider(null)}>Cancelar</Button>
                    <Button size="sm" onClick={() => saveEditing(provider.id, provider.type)}>Guardar</Button>
                  </div>
                </div>
              )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )

  const renderShortcuts = () => (
    <div className="max-w-2xl">
      <h3 className="font-medium text-text mb-4 flex items-center gap-2">
        <Keyboard className="h-5 w-5" />
        Atajos de teclado
      </h3>
      <div className="space-y-2">
        {SHORTCUTS.map((shortcut) => (
          <div key={shortcut.action} className="flex items-center justify-between px-4 py-3 bg-surface border border-border rounded-lg">
            <span className="text-text">{shortcut.action}</span>
            <kbd className="px-3 py-1 bg-surface-elevated border border-border-input rounded text-sm font-mono text-text-muted">
              {shortcut.keys}
            </kbd>
          </div>
        ))}
      </div>
    </div>
  )

  const renderAdvanced = () => (
    <div className="max-w-2xl space-y-6">
      <section>
        <h3 className="font-medium text-text mb-4 flex items-center gap-2">
          <Trash2 className="h-5 w-5" />
          Zona de peligro
        </h3>
        <div className="space-y-4 p-4 bg-danger/10 border border-danger/30 rounded-lg">
          <div>
            <p className="font-medium text-danger">Eliminar todos los datos</p>
            <p className="text-sm text-text-muted">Esto eliminará conversaciones, proveedores, configuraciones y claves API. No se puede deshacer.</p>
          </div>
          <Button variant="danger" onClick={() => { /* confirm and delete */ }}>
            <Trash2 className="h-4 w-4 mr-2" />
            Eliminar todo
          </Button>
        </div>
      </section>

      <section>
        <h3 className="font-medium text-text mb-4 flex items-center gap-2">
          <Layout className="h-5 w-5" />
          Información de la app
        </h3>
        <div className="space-y-2 text-sm">
          <div className="flex justify-between">
            <span className="text-text-muted">Versión</span>
            <span className="text-text">0.1.0</span>
          </div>
          <div className="flex justify-between">
            <span className="text-text-muted">Framework</span>
            <span className="text-text">Tauri v2 + React 19</span>
          </div>
          <div className="flex justify-between">
            <span className="text-text-muted">Backend</span>
            <span className="text-text">Rust + SQLite</span>
          </div>
        </div>
      </section>
    </div>
  )

  const tabContent = {
    profile: () => <ProfileSettings />,
    general: renderGeneral,
    appearance: renderAppearance,
    providers: renderProviders,
    tools: () => <ToolsSettings />,
    shortcuts: renderShortcuts,
    advanced: renderAdvanced,
  }

  return (
    <div className="flex h-full">
      {/* Sidebar tabs */}
      <aside className="w-56 bg-surface border-r border-border flex flex-col">
        <div className="p-4 border-b border-border">
          <h2 className="font-semibold text-text">Configuración</h2>
        </div>
        <nav ref={navRef} className="relative flex-1 p-3 space-y-1 overflow-y-auto">
          {/* Fondo de la pestaña activa: se desliza de una a otra */}
          {pill && (
            <span
              aria-hidden="true"
              className="absolute left-3 right-3 rounded-lg bg-accent/10 transition-[transform,height] duration-300 motion-reduce:transition-none"
              style={{ top: 0, height: pill.height, transform: `translateY(${pill.top}px)`, transitionTimingFunction: 'cubic-bezier(0.34, 1.3, 0.64, 1)' }}
            />
          )}
          {tabs.map((tab) => (
            <button
              key={tab.id}
              data-tab={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'relative w-full px-3 py-2.5 rounded-lg text-left transition-colors flex items-center gap-3',
                activeTab === tab.id
                  ? 'text-accent'
                  : 'text-text-muted hover:bg-surface-elevated/60 hover:text-text'
              )}
            >
              <tab.icon className="h-5 w-5 flex-shrink-0" />
              <span>{tab.label}</span>
            </button>
          ))}
        </nav>
        <div className="p-4 border-t border-border">
          <Button variant="ghost" className="w-full justify-start whitespace-nowrap !px-2" onClick={goBack}>
            <ChevronRight className="h-4 w-4 mr-2" style={{ transform: 'rotate(180deg)' }} />
            {backView === 'code' ? 'Volver a Kairos Code' : 'Volver al chat'}
          </Button>
        </div>
      </aside>

      {/* Content */}
      <main className="flex-1 overflow-y-auto p-8">
        <div className="max-w-4xl mx-auto animate-in">
          {tabContent[activeTab as keyof typeof tabContent]?.()}
        </div>
      </main>

      {/* Modals */}
      <Modal isOpen={showAddProvider} onClose={() => setShowAddProvider(false)} title="Agregar proveedor">
        <div className="space-y-4">
          <Select
            label="Tipo"
            value={newProviderForm.type}
            onChange={(e) => setNewProviderForm({ ...newProviderForm, type: e.target.value as ProviderType })}
            options={Object.entries(PROVIDER_CONFIGS).map(([key, cfg]) => ({ value: key, label: cfg.name }))}
          />
          <Input
            label="Nombre"
            value={newProviderForm.name}
            onChange={(e) => setNewProviderForm({ ...newProviderForm, name: e.target.value })}
            placeholder={`Mi ${PROVIDER_CONFIGS[newProviderForm.type].name.replace(/ \(.*\)$/, '')}`}
          />
          <Input
            label={PROVIDER_CONFIGS[newProviderForm.type].requiresApiKey ? 'API Key' : 'API Key (opcional)'}
            type="password"
            value={newProviderForm.apiKey}
            onChange={(e) => setNewProviderForm({ ...newProviderForm, apiKey: e.target.value })}
            placeholder={PROVIDER_CONFIGS[newProviderForm.type].requiresApiKey ? 'sk-...' : 'La de tu servidor, si la pide'}
            autoComplete="off"
          />
          <Input
            label={newProviderForm.type === 'custom' ? 'Base URL' : 'Base URL (opcional)'}
            value={newProviderForm.baseUrl}
            onChange={(e) => setNewProviderForm({ ...newProviderForm, baseUrl: e.target.value })}
            placeholder={PROVIDER_CONFIGS[newProviderForm.type].defaultBaseUrl || 'https://mi-servidor.com/v1'}
          />
          <div className="flex justify-end gap-2 pt-4">
            <Button variant="secondary" onClick={() => setShowAddProvider(false)}>Cancelar</Button>
            <Button onClick={handleSaveProvider}>Guardar</Button>
          </div>
        </div>
      </Modal>

    </div>
  )
}

const Switch = ({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) => (
  <button
    onClick={() => onChange(!checked)}
    className={cn(
      'relative w-11 h-6 rounded-full transition-colors',
      checked ? 'bg-accent' : 'bg-border-input'
    )}
    role="switch"
    aria-checked={checked}
  >
    <span
      className={cn(
        'absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform',
        checked && 'translate-x-5'
      )}
    />
  </button>
)
