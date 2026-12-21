---
name: ui-effects
description: >-
  Efectos visuales y de interacción para Kairos: imagen reconstruida como campo de puntos
  (semitono), código QR de puntos con onda, tarjeta que se inclina hacia el puntero,
  sonidos cortos de interfaz al pulsar, entrada de código de un solo uso (OTP)
  segmentada y menú de navegación con indicador que se desliza. Úsala para dar acabado
  y detalle a pantallas como Onboarding, Ajustes, Perfil o la bienvenida.
---

# Efectos de interfaz

Lee antes `kairos-ui-base`. Todos se desactivan o simplifican con movimiento reducido.

## Halftone Dots — «An image rebuilt as a field of dots»
Rejilla de puntos cuyo tamaño depende del brillo de la imagen en ese punto; los puntos
reaccionan al puntero (crecen o se apartan en un radio).
- `<HalftoneImage src cell={6} />` en `<canvas>`: muestrea la imagen en una canvas oculta,
  dibuja círculos con radio ∝ (1 − luminancia). Redibuja solo cuando cambia el puntero o
  el tamaño (`ResizeObserver`), con `devicePixelRatio`.
- Uso: fondo de la pantalla de bienvenida/Onboarding con el logo de Kairos; estado de
  carga de imágenes en `generative-ui`.

## QR Code — «A code in dots that ripples»
QR hecho de puntos redondeados con logo en el centro; al aparecer o pasar el ratón, una
onda recorre los puntos desde el centro.
- Generador QR propio (modo byte, corrección M) en `src/utils/qr.ts`, o propone una
  dependencia pequeña si sale muy largo. Pinta en SVG; la onda es un `animation-delay`
  según la distancia al centro.
- Uso: compartir un enlace o un artefacto, o emparejar dispositivos si se añade.

## Payment Card — «A card that tilts to the pointer»
Tarjeta con degradado que rota en 3D hacia el puntero (`perspective` + `rotateX/Y` ±8°) y
un brillo que sigue al ratón; vuelve a su sitio con muelle al salir.
- Hook `useTilt(ref, { max: 8 })` reutilizable.
- Uso: tarjeta del plan/uso en `UsageIndicator.tsx`, tarjetas de proveedores en Onboarding.

## Sound — «The cue every press answers with»
Pequeños sonidos al pulsar (clic suave, éxito, error) sintetizados con Web Audio
(osciladores + envolvente de 30–120 ms), sin archivos.
- `src/utils/sound.ts` con `playCue('tap'|'success'|'error'|'send')`.
- **Desactivado por defecto**; interruptor en Ajustes → Apariencia «Sonidos de interfaz»
  y control de volumen. Úsalo al enviar, al terminar una respuesta y en errores.

## Input OTP — «A segmented one-time-code input»
Casillas separadas (6) que avanzan solas, aceptan pegar el código completo y retroceso.
Un solo `<input>` real oculto (para autocompletar y lectores de pantalla) y las casillas
pintadas encima; el cursor parpadea en la casilla activa.

## Navigation Menu — «A collection of navigation links»
Fila de pestañas con desplegable («Products ⌄ Solutions ⌄ Developers ⌄»): un fondo
gris que **se desliza** a la pestaña bajo el ratón y un panel que cambia de altura con
animación según el contenido.
- Uso: pestañas de `src/pages/Settings.tsx` y de la pantalla de Skills/Conectores.

## Advertisement (no aplicar)
El catálogo tiene un hueco de patrocinio. Kairos no muestra anuncios: **no lo implementes**.

## Comprobar

- 60 fps al mover el ratón sobre semitono e inclinación (perfil del navegador).
- QR legible con la cámara del móvil.
- Sonidos apagados por defecto. `npm run build:check` pasa.
