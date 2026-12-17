import { useState } from 'react'
import { cn } from '@/utils/helpers'
import { ArrowRight, Check, Zap, Brain, Globe, Server, Settings, Key, CheckCircle } from 'lucide-react'
import { Button, Input } from '@/components/ui'
import { useAppStore } from '@/stores/appStore'
import { useProviders, useConversations } from '@/hooks'
import { PROVIDER_CONFIGS, type ProviderType } from '@/types'
import { useToast } from '@/components/ui/Toast'

const steps = [
  { id: 'provider', title: 'Proveedor', description: 'Elige tu proveedor de IA' },
  { id: 'api-key', title: 'API Key', description: 'Configura tu clave de acceso' },
  { id: 'model', title: 'Modelo', description: 'Selecciona el modelo a usar' },
  { id: 'ready', title: '¡Listo!', description: 'Empieza a chatear' },
]

export function Onboarding() {
  const {
    providers,
    setCurrentView,
    setSelectedProvider,
    selectedModelId,
    setSelectedModel,
    setActiveConversation,
  } = useAppStore()

  const { addProvider, previewModels } = useProviders()
  const { createConversation } = useConversations()
  const { success, error } = useToast()

  const [step, setStep] = useState(0)
  const [providerType, setProviderType] = useState<ProviderType>('anthropic')
  const [apiKey, setApiKey] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [models, setModels] = useState<Array<{ id: string; name: string }>>([])
  const [testing, setTesting] = useState(false)
  const [fetchingModels] = useState(false)
  const [saving, setSaving] = useState(false)
  const [keyValid, setKeyValid] = useState(false)

  const config = PROVIDER_CONFIGS[providerType]

  const handleProviderSelect = (type: ProviderType) => {
    setProviderType(type)
    setBaseUrl('')
    setApiKey('')
    setKeyValid(false)
    setModels([])
    setSelectedModel(null)
  }

  /** Prueba la configuración sin guardarla y carga los modelos. */
  const handleTestConnection = async () => {
    if (!apiKey.trim() && config.requiresApiKey) {
      error('Se requiere API Key', 'Por favor ingresa tu clave de API')
      return
    }
    if (providerType === 'custom' && !baseUrl.trim()) {
      error('Falta la Base URL', 'Indica la URL de tu servidor compatible con OpenAI')
      return
    }

    setTesting(true)
    try {
      const result = await previewModels({
        name: config.name,
        type: providerType,
        apiKey: apiKey.trim() || undefined,
        baseUrl: baseUrl.trim() || undefined,
      })
      if (!result.success) {
        error('Error de conexión', result.message)
        setKeyValid(false)
        return
      }
      const options = (result.models ?? [])
        .filter((m) => m.enabled)
        .map((m) => ({ id: m.id, name: m.displayName || m.name }))
      setModels(options)
      setKeyValid(true)
      success('Conexión exitosa', result.message)
      if (options.length > 0) setSelectedModel(options[0].id)
      setStep(2)
    } catch (err) {
      error('Error', errorMessage(err))
      setKeyValid(false)
    } finally {
      setTesting(false)
    }
  }

  const handleSave = async () => {
    if (!selectedModelId) {
      error('Elige un modelo')
      return
    }
    setSaving(true)
    try {
      const existing = providers.filter((p) => p.type === providerType).length
      const newProvider = await addProvider({
        name: existing > 0 ? `${config.name} ${existing + 1}` : config.name,
        type: providerType,
        apiKey: apiKey.trim() || undefined,
        baseUrl: baseUrl.trim() || undefined,
        defaultModelId: selectedModelId,
      })
      setSelectedProvider(newProvider.id)
      setSelectedModel(selectedModelId)
      const conv = await createConversation({ providerId: newProvider.id, modelId: selectedModelId })
      setActiveConversation(conv.id)
      success('Configurado', `${config.name} guardado correctamente`)
      setCurrentView('chat')
    } catch (err) {
      error('Error', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const canProceed = () => {
    switch (step) {
      case 0: return true
      case 1: return !config.requiresApiKey || !!apiKey.trim()
      case 2: return !!selectedModelId
      case 3: return true
      default: return false
    }
  }

  const currentStep = steps[step]

  return (
    <div className="h-full overflow-y-auto p-8 flex">
      <div className="w-full max-w-2xl animate-in m-auto">
        {/* Progress */}
        <div className="mb-8">
          <div className="flex items-center justify-between mb-4">
            {steps.map((s, i) => (
              <div key={s.id} className="flex flex-col items-center flex-1 relative">
                <div
                  className={cn(
                    'w-10 h-10 rounded-full flex items-center justify-center text-sm font-medium transition-all',
                    i < step ? 'bg-accent text-on-accent' :
                    i === step ? 'bg-accent/20 text-accent border-2 border-accent' :
                    'bg-surface-elevated border-2 border-border text-text-muted'
                  )}
                >
                  {i < step ? <Check className="h-5 w-5" /> : i + 1}
                </div>
                <span className={cn('mt-2 text-xs text-center', i <= step ? 'text-text' : 'text-text-muted')}>
                  {s.title}
                </span>
                {i < steps.length - 1 && (
                  <div
                    className={cn(
                        'absolute top-5 left-1/2 w-full h-0.5 -z-10',
                        i < step ? 'bg-accent' : 'bg-border'
                      )}
                  />
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Step Content */}
        <div className="bg-surface-elevated border border-border rounded-xl p-8">
          <div className="mb-6">
            <h1 className="text-2xl font-bold text-text">{currentStep.title}</h1>
            <p className="text-text-muted mt-1">{currentStep.description}</p>
          </div>

          {step === 0 && (
            <div className="space-y-3">
              {Object.entries(PROVIDER_CONFIGS).map(([key, cfg]) => (
                <button
                  key={key}
                  onClick={() => handleProviderSelect(key as ProviderType)}
                  className={cn(
                    'w-full p-4 rounded-lg border-2 transition-all text-left flex items-center gap-4',
                    providerType === key
                      ? 'border-accent bg-accent/10'
                      : 'border-border hover:border-accent/50 hover:bg-surface'
                  )}
                >
                  <div className={cn(
                    'p-3 rounded-lg flex-shrink-0',
                    providerType === key ? 'bg-accent text-on-accent' : 'bg-surface border border-border'
                  )}>
                    {key === 'anthropic' && <Brain className="h-6 w-6" />}
                    {key === 'openai' && <Zap className="h-6 w-6" />}
                    {key === 'google' && <Globe className="h-6 w-6" />}
                    {key === 'openrouter' && <Globe className="h-6 w-6" />}
                    {key === 'ollama' && <Server className="h-6 w-6" />}
                    {key === 'custom' && <Settings className="h-6 w-6" />}
                  </div>
                  <div className="flex-1">
                    <p className="font-medium text-text">{cfg.name}</p>
                    <p className="text-sm text-text-muted">
                      {cfg.requiresApiKey ? 'Requiere API Key' : 'Sin API Key (local)'}
                    </p>
                  </div>
                  {providerType === key && <Check className="h-5 w-5 text-accent" />}
                </button>
              ))}
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-text mb-2">
                  API Key {!config.requiresApiKey && '(opcional)'}
                </label>
                <Input
                  type="password"
                  value={apiKey}
                  onChange={(e) => { setApiKey(e.target.value); setKeyValid(false) }}
                  placeholder={config.requiresApiKey ? 'sk-...' : providerType === 'ollama' ? 'Solo si tu servidor de Ollama la pide' : 'La de tu servidor, si la pide'}
                  leftIcon={<Key className="h-4 w-4" />}
                />
                {config.requiresApiKey && !apiKey && (
                  <p className="text-sm text-danger mt-1">La API Key es requerida para {config.name}</p>
                )}
              </div>

              {(config.defaultBaseUrl !== undefined) && (
                <div>
                  <label className="block text-sm font-medium text-text mb-2">
                    Base URL {providerType === 'custom' ? '(requerida)' : '(opcional)'}
                  </label>
                  <Input
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder={config.defaultBaseUrl || 'https://mi-servidor.com/v1'}
                    leftIcon={<Globe className="h-4 w-4" />}
                  />
                </div>
              )}

              <Button
                variant="primary"
                className="w-full"
                onClick={handleTestConnection}
                loading={testing}
                disabled={!canProceed()}
              >
                {testing ? 'Probando...' : 'Probar conexión y obtener modelos'}
              </Button>

              {keyValid && (
                <div className="p-3 bg-success/10 border border-success/30 rounded-lg flex items-center gap-2 text-success">
                  <CheckCircle className="h-5 w-5" />
                  <span>Conexión verificada. Modelos disponibles.</span>
                </div>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <label className="block text-sm font-medium text-text mb-2">Selecciona un modelo</label>
              {fetchingModels ? (
                <div className="space-y-2" aria-busy="true">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <div key={i} className="h-12 bg-surface border border-border rounded-lg animate-pulse" />
                  ))}
                </div>
              ) : models.length > 0 ? (
                <div className="max-h-60 overflow-y-auto space-y-2">
                  {models.map((model) => (
                    <button
                      key={model.id}
                      onClick={() => { setSelectedModel(model.id); setStep(3) }}
                      className={cn(
                        'w-full p-4 rounded-lg border-2 transition-all text-left',
                        selectedModelId === model.id
                          ? 'border-accent bg-accent/10'
                          : 'border-border hover:border-accent/50 hover:bg-surface'
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-text">{model.name}</span>
                        {selectedModelId === model.id && <Check className="h-5 w-5 text-accent" />}
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="text-sm text-text-muted">
                    El proveedor no devolvió una lista de modelos. Escribe el identificador del modelo:
                  </p>
                  <Input
                    value={selectedModelId ?? ''}
                    onChange={(e) => setSelectedModel(e.target.value.trim() || null)}
                    placeholder={config.defaultModels?.[0] ?? 'nombre-del-modelo'}
                  />
                </div>
              )}
            </div>
          )}

          {step === 3 && (
            <div className="text-center py-8">
              <div className="p-4 bg-accent/10 rounded-full w-16 h-16 mx-auto mb-4 flex items-center justify-center">
                <Check className="h-8 w-8 text-accent" />
              </div>
              <h2 className="text-xl font-bold text-text mb-2">¡Todo listo!</h2>
              <p className="text-text-muted mb-6">
                {providerType === 'ollama'
                  ? 'Conectado a Ollama localmente'
                  : `${PROVIDER_CONFIGS[providerType].name} configurado con ${models.find(m => m.id === selectedModelId)?.name || 'modelo seleccionado'}`}
              </p>
              <Button variant="primary" size="lg" onClick={handleSave} loading={saving}>
                {saving ? 'Guardando...' : 'Empezar a chatear'}
              </Button>
            </div>
          )}

          {/* Navigation */}
          <div className="flex justify-between mt-8 pt-6 border-t border-border">
            <Button
              variant="ghost"
              onClick={() => setStep((s) => Math.max(0, s - 1))}
              disabled={step === 0}
            >
              <ArrowRight className="h-4 w-4 mr-2" style={{ transform: 'rotate(180deg)' }} />
              Anterior
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (step === 1) handleTestConnection()
                else if (step === 2 && selectedModelId) setStep(3)
                else if (step === 3) handleSave()
                else setStep((s) => Math.min(steps.length - 1, s + 1))
              }}
              disabled={!canProceed()}
              loading={testing || fetchingModels || saving}
            >
              {step === steps.length - 1 ? 'Empezar a chatear' : 'Continuar'}
              <ArrowRight className="h-4 w-4 ml-2" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

function errorMessage(err: unknown): string {
  if (typeof err === 'string') return err
  if (err instanceof Error) return err.message
  return 'Error desconocido'
}
