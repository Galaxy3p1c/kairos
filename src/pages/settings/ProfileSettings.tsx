import { useEffect, useRef, useState } from 'react'
import { Camera, Trash2, Check, UserRound } from 'lucide-react'
import { Button, Input, Textarea } from '@/components/ui'
import { useToast } from '@/components/ui/Toast'
import { useSettings } from '@/hooks'
import { UserAvatar } from '@/components/profile/UserAvatar'
import { cn } from '@/utils/helpers'

const COLORS = ['#00d4aa', '#3b9eff', '#8b5cf6', '#ec4899', '#f97316', '#eab308', '#22c55e', '#64748b']
const MAX_ABOUT = 1500

/** Recorta la imagen al centro en un cuadrado de 256 px y la devuelve como data URL. */
function toAvatar(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      const side = Math.min(img.width, img.height)
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 256
      const ctx = canvas.getContext('2d')!
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256)
      URL.revokeObjectURL(url)
      resolve(canvas.toDataURL('image/jpeg', 0.85))
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No es una imagen válida')) }
    img.src = url
  })
}

export function ProfileSettings() {
  const { settings, updateSettings } = useSettings()
  const { success, error } = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState({
    name: settings.userName ?? '',
    avatar: settings.userAvatar ?? '',
    color: settings.userColor || COLORS[0],
    about: settings.userAbout ?? '',
    instructions: settings.userInstructions ?? '',
  })
  // Si los ajustes llegan después de montar (primera carga), se rellenan.
  useEffect(() => {
    setDraft({
      name: settings.userName ?? '',
      avatar: settings.userAvatar ?? '',
      color: settings.userColor || COLORS[0],
      about: settings.userAbout ?? '',
      instructions: settings.userInstructions ?? '',
    })
  }, [settings.userName, settings.userAvatar, settings.userColor, settings.userAbout, settings.userInstructions])

  const dirty =
    draft.name !== (settings.userName ?? '') ||
    draft.avatar !== (settings.userAvatar ?? '') ||
    draft.color !== (settings.userColor || COLORS[0]) ||
    draft.about !== (settings.userAbout ?? '') ||
    draft.instructions !== (settings.userInstructions ?? '')

  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      setDraft((d) => ({ ...d, avatar: '' }))
      const avatar = await toAvatar(file)
      setDraft((d) => ({ ...d, avatar }))
    } catch (err) {
      error('No se pudo usar la imagen', err instanceof Error ? err.message : String(err))
    }
  }

  const save = async () => {
    try {
      await updateSettings({
        userName: draft.name.trim(),
        userAvatar: draft.avatar,
        userColor: draft.color,
        userAbout: draft.about.trim(),
        userInstructions: draft.instructions.trim(),
      })
      success('Perfil guardado')
    } catch (err) {
      error('No se pudo guardar', err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="space-y-8 max-w-2xl">
      <section>
        <h3 className="font-medium text-text mb-4 flex items-center gap-2">
          <UserRound className="h-5 w-5" />
          Perfil
        </h3>

        <div className="flex items-center gap-6">
          <div className="relative group">
            <UserAvatar size="xl" override={draft} />
            <button
              onClick={() => fileRef.current?.click()}
              className="absolute inset-0 rounded-full bg-black/55 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
              aria-label="Cambiar foto"
            >
              <Camera className="h-6 w-6" />
            </button>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={pick} />
          </div>
          <div className="space-y-3">
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()}>
                <Camera className="h-4 w-4 mr-1.5" />
                {draft.avatar ? 'Cambiar foto' : 'Subir foto'}
              </Button>
              {draft.avatar && (
                <Button variant="ghost" size="sm" onClick={() => setDraft((d) => ({ ...d, avatar: '' }))}>
                  <Trash2 className="h-4 w-4 mr-1.5" />
                  Quitar
                </Button>
              )}
            </div>
            {!draft.avatar && (
              <div className="flex gap-2" role="radiogroup" aria-label="Color del avatar">
                {COLORS.map((c) => (
                  <button
                    key={c}
                    role="radio"
                    aria-checked={draft.color === c}
                    aria-label={`Color ${c}`}
                    onClick={() => setDraft((d) => ({ ...d, color: c }))}
                    className={cn(
                      'h-6 w-6 rounded-full flex items-center justify-center transition-transform hover:scale-110',
                      draft.color === c && 'ring-2 ring-offset-2 ring-offset-bg ring-text'
                    )}
                    style={{ backgroundColor: c }}
                  >
                    {draft.color === c && <Check className="h-3.5 w-3.5 text-black/70" />}
                  </button>
                ))}
              </div>
            )}
            <p className="text-xs text-text-muted">La foto se recorta en cuadrado y solo se guarda en este equipo.</p>
          </div>
        </div>
      </section>

      <Input
        label="¿Cómo te llamas?"
        placeholder="Tu nombre"
        value={draft.name}
        maxLength={60}
        onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
        helperText="Se muestra en la app y Kairos lo usará para dirigirse a ti."
      />

      <Textarea
        label="¿Qué debería saber Kairos de ti?"
        placeholder="Por ejemplo: soy diseñador en una agencia pequeña, trabajo con React y Figma, vivo en Madrid…"
        rows={4}
        maxLength={MAX_ABOUT}
        value={draft.about}
        onChange={(e) => setDraft((d) => ({ ...d, about: e.target.value }))}
        helperText={`Kairos lo tendrá en cuenta en todas las conversaciones. ${draft.about.length}/${MAX_ABOUT}`}
      />

      <Textarea
        label="¿Cómo quieres que te responda?"
        placeholder="Por ejemplo: respuestas cortas y directas, tutéame, ejemplos de código en TypeScript…"
        rows={3}
        maxLength={MAX_ABOUT}
        value={draft.instructions}
        onChange={(e) => setDraft((d) => ({ ...d, instructions: e.target.value }))}
        helperText={`${draft.instructions.length}/${MAX_ABOUT}`}
      />

      <div className="flex items-center gap-3">
        <Button onClick={save} disabled={!dirty}>Guardar perfil</Button>
        {dirty && <span className="text-sm text-text-muted">Tienes cambios sin guardar</span>}
      </div>
    </div>
  )
}
