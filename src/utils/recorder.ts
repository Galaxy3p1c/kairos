/**
 * Grabación de voz para el dictado: micrófono → WAV mono de 16 kHz (en base64).
 * No depende de la API de voz del navegador, que no existe dentro de la app.
 */
const TARGET_RATE = 16000
/** Máximo de grabación (para no mandar audios enormes). */
export const MAX_SECONDS = 120

export interface Recording {
  /** Termina y devuelve el WAV en base64 (vacío si no se grabó nada). */
  stop: () => Promise<string>
  /** Cancela sin devolver nada. */
  cancel: () => void
}

/** Empieza a grabar. `onLevel` recibe el volumen (0–1) unas 30 veces por segundo. */
export async function startRecording(onLevel?: (level: number) => void, onLimit?: () => void): Promise<Recording> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Este sistema no permite usar el micrófono desde Kairos.')
  }
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    })
  } catch (e) {
    const name = (e as DOMException)?.name
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      throw new Error('Kairos no tiene permiso para usar el micrófono. Actívalo en Ajustes del sistema → Privacidad → Micrófono.')
    }
    if (name === 'NotFoundError') throw new Error('No se encontró ningún micrófono.')
    throw new Error(`No se pudo abrir el micrófono: ${(e as Error)?.message ?? e}`)
  }

  const ctx = new AudioContext()
  const source = ctx.createMediaStreamSource(stream)
  const processor = ctx.createScriptProcessor(4096, 1, 1)
  const chunks: Float32Array[] = []
  let samples = 0
  let done = false

  processor.onaudioprocess = (e) => {
    if (done) return
    const data = e.inputBuffer.getChannelData(0)
    chunks.push(new Float32Array(data))
    samples += data.length
    if (onLevel) {
      let sum = 0
      for (let i = 0; i < data.length; i += 4) sum += data[i] * data[i]
      onLevel(Math.min(1, Math.sqrt(sum / (data.length / 4)) * 4))
    }
    if (samples / ctx.sampleRate >= MAX_SECONDS) onLimit?.()
  }
  source.connect(processor)
  processor.connect(ctx.destination)

  const cleanup = () => {
    done = true
    processor.disconnect()
    source.disconnect()
    stream.getTracks().forEach((t) => t.stop())
    ctx.close().catch(() => {})
  }

  return {
    stop: async () => {
      const rate = ctx.sampleRate
      cleanup()
      if (samples === 0) return ''
      const merged = new Float32Array(samples)
      let off = 0
      for (const c of chunks) {
        merged.set(c, off)
        off += c.length
      }
      return toBase64(encodeWav(downsample(merged, rate, TARGET_RATE), TARGET_RATE))
    },
    cancel: cleanup,
  }
}

/** Reduce la frecuencia de muestreo promediando (suficiente para voz). */
export function downsample(input: Float32Array, from: number, to: number): Float32Array {
  if (to >= from) return input
  const ratio = from / to
  const out = new Float32Array(Math.floor(input.length / ratio))
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio)
    const end = Math.min(input.length, Math.floor((i + 1) * ratio))
    let sum = 0
    for (let j = start; j < end; j++) sum += input[j]
    out[i] = sum / Math.max(1, end - start)
  }
  return out
}

/** WAV PCM de 16 bits, mono. */
export function encodeWav(samples: Float32Array, rate: number): Uint8Array {
  const buf = new ArrayBuffer(44 + samples.length * 2)
  const v = new DataView(buf)
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + samples.length * 2, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return new Uint8Array(buf)
}

function toBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(bin)
}
