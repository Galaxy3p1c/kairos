import { useEffect, useRef, useState } from 'react'

/** ¿Ha pedido el sistema menos movimiento? */
export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)

const GLYPHS = 'abcdefghijklmnopqrstuvwxyzáéíóúñ·•—_/\\<>'

/**
 * Texto que, al cambiar, pasa por letras al azar y se va asentando de izquierda a derecha
 * (efecto «scramble»). Con movimiento reducido cambia sin más.
 */
export function useScramble(text: string, duration = 420, from?: string): string {
  // `from`: texto del que partir al montarse (p. ej. el estado anterior en otro componente).
  const [shown, setShown] = useState(from ?? text)
  const prev = useRef(from ?? text)

  useEffect(() => {
    if (text === prev.current) return
    // `prev` cambia al terminar: si la animación se interrumpe, la siguiente la completa.
    const from = prev.current
    if (prefersReducedMotion()) {
      prev.current = text
      setShown(text)
      return
    }
    const len = Math.max(from.length, text.length)
    const start = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration)
      // Cada letra se asienta un poco después que la anterior.
      let out = ''
      for (let i = 0; i < len; i++) {
        const settleAt = (i / len) * 0.7 + 0.3
        const target = text[i] ?? ''
        if (t >= settleAt) out += target
        else if (target === ' ') out += ' '
        else out += GLYPHS[(Math.random() * GLYPHS.length) | 0]
      }
      setShown(t >= 1 ? text : out)
      if (t < 1) frame = requestAnimationFrame(tick)
      else prev.current = text
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [text, duration])

  return shown
}

/**
 * Número que se anima hasta su nuevo valor (cuenta hacia arriba o abajo en `duration` ms).
 */
export function useAnimatedNumber(value: number, duration = 500): number {
  const [shown, setShown] = useState(value)
  const from = useRef(value)

  useEffect(() => {
    const start = from.current
    if (start === value || prefersReducedMotion()) {
      from.current = value
      setShown(value)
      return
    }
    const t0 = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / duration)
      const eased = 1 - Math.pow(1 - t, 3)
      const v = start + (value - start) * eased
      from.current = v
      setShown(v)
      if (t < 1) frame = requestAnimationFrame(tick)
      else from.current = value
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [value, duration])

  return shown
}
