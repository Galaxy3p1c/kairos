/** Imágenes del chat: reducir antes de enviar y saber si el modelo las entiende. */

/** Lado mayor con el que se envían (los modelos no ganan nada con más y cuesta tokens). */
export const MAX_IMAGE_SIDE = 1568
/** Formatos que aceptan todos los proveedores. */
export const SUPPORTED_IMAGES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

/**
 * Prepara una imagen para enviarla: si es grande o pesa mucho la reduce a JPEG
 * (PNG si tiene transparencia); los GIF se dejan tal cual. Devuelve un data URL.
 */
export async function prepareImage(dataUrl: string, mimeType: string): Promise<{ data: string; mimeType: string; size: number }> {
  const bytes = Math.floor((dataUrl.length - dataUrl.indexOf(',') - 1) * 0.75)
  if (mimeType === 'image/gif') return { data: dataUrl, mimeType, size: bytes }
  const img = await loadImage(dataUrl)
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
  const supported = SUPPORTED_IMAGES.includes(mimeType)
  if (scale === 1 && bytes < 1_500_000 && supported) return { data: dataUrl, mimeType, size: bytes }

  const w = Math.max(1, Math.round(img.naturalWidth * scale))
  const h = Math.max(1, Math.round(img.naturalHeight * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(img, 0, 0, w, h)
  const keepAlpha = mimeType === 'image/png' && hasTransparency(ctx, w, h)
  const outType = keepAlpha ? 'image/png' : 'image/jpeg'
  const out = canvas.toDataURL(outType, 0.85)
  return { data: out, mimeType: outType, size: Math.floor((out.length - out.indexOf(',') - 1) * 0.75) }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('No se pudo leer la imagen'))
    img.src = src
  })
}

function hasTransparency(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  const { data } = ctx.getImageData(0, 0, w, h)
  for (let i = 3; i < data.length; i += 4 * 16) if (data[i] < 250) return true
  return false
}

/**
 * ¿Entiende imágenes este modelo? Por el nombre, porque los proveedores casi nunca lo dicen.
 * `null` = no se sabe (no se avisa).
 */
export function modelSeesImages(modelId: string | null | undefined): boolean | null {
  if (!modelId) return null
  const m = modelId.toLowerCase()
  if (/(embed|whisper|tts|dall-e|imagen|audio|transcribe|gpt-3\.5|o1-mini|o3-mini|deepseek-(chat|coder|r1|reasoner)|codestral|-instruct-v0)/.test(m)) {
    return false
  }
  if (/(claude|gemini|gemma-?3|gpt-4o|gpt-4\.1|gpt-4-turbo|gpt-5|\bo[134]\b|o4-|o3$|vision|-vl|llava|pixtral|llama-?4|llama-3\.2-(11|90)b|qwen.*vl|grok-(2-vision|4)|mistral-(small|medium)-3)/.test(m)) {
    return true
  }
  return null
}
