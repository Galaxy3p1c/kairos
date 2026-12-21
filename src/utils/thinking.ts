import type { ProviderType } from '../types'

/** (mayor, menor) de un id de Claude. Igual que `claude_version` en providers.rs. */
function claudeVersion(model: string): [number, number] | null {
  const id = (model.split('/').pop() ?? model).toLowerCase()
  if (id.startsWith('claude-fable') || id.startsWith('claude-mythos')) return [5, 0]
  const v3 = id.match(/^claude-3-(\d+)/)
  if (v3) return [3, Number(v3[1])]
  const m = id.match(/^claude-(?:opus|sonnet|haiku)-(\d+)(?:[-.](\d{1,2})(?!\d))?/)
  if (!m) return null
  return [Number(m[1]), m[2] ? Number(m[2]) : 0]
}

function claudeThinks(model: string): boolean {
  const v = claudeVersion(model)
  if (!v) return false
  const [major, minor] = v
  return major >= 4 || (major === 3 && minor === 7)
}

/**
 * ¿Admite pensamiento extendido este modelo? Debe coincidir con lo que envía el backend
 * (providers.rs): Claude 3.7+, Gemini 2.5/3, o-series y GPT-5 de OpenAI y lo mismo en OpenRouter.
 */
export function supportsThinking(type: ProviderType | undefined, modelId: string | null | undefined): boolean {
  if (!type || !modelId) return false
  const id = modelId.toLowerCase()
  const openai = (m: string) => /^(o1|o3|o4|gpt-5)/.test(m)
  switch (type) {
    case 'anthropic':
      return claudeThinks(id)
    case 'google':
      return id.includes('gemini-2.5') || id.includes('gemini-3')
    case 'openai':
      return openai(id)
    case 'openrouter':
      return (
        openai(id.split('/').pop() ?? id) ||
        id.includes('deepseek-r1') ||
        id.includes('qwq') ||
        (id.startsWith('anthropic/') && claudeThinks(id)) ||
        id.startsWith('google/gemini-2.5') ||
        id.startsWith('google/gemini-3')
      )
    default:
      return false
  }
}

/** «Pensó 12 s», «Pensó 1 min 5 s». */
export function thoughtFor(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000))
  if (s < 60) return `Pensó ${s} s`
  const m = Math.floor(s / 60)
  return `Pensó ${m} min${s % 60 ? ` ${s % 60} s` : ''}`
}
