---
name: morphing-icons
description: >-
  Crea en Kairos iconos SVG que se transforman suavemente en su siguiente estado
  (copiar→copiado, play↔pausa, menú↔cerrar, sol↔luna, ojo abierto↔cerrado,
  candado cerrado↔abierto, volumen↔silencio, descargar→hecho, cuadrícula↔filas,
  alineación, micrófono↔escuchando, bocadillo↔escribiendo). Úsala para añadir o cambiar
  iconos animados con estado, o para sustituir iconos de lucide que cambian de uno a otro.
---

# Iconos que se transforman (morphing icons)

> **Ya hecho en Kairos (0.1.13):** `CopyIcon` y `DownloadIcon` en `src/components/ui/MorphIcons.tsx`
> (con los estilos `.morph-icon` de `src/index.css`), usados en mensajes y bloques de código.
> Pendiente: el resto de iconos de la tabla.

Lee antes `kairos-ui-base`.

## Qué se vio en el vídeo

Una cuadrícula de iconos de trazo fino (24 px, trazo 1.5). Al pulsar cada uno, sus
líneas **se deforman de un estado al otro** en lugar de cambiar de golpe:

| Icono | Prop booleana | Estado A → Estado B |
|---|---|---|
| CopyIcon | `copied` | dos cuadrados → círculo con check |
| PlayPauseIcon | `playing` | triángulo → dos barras |
| MenuIcon | `open` | tres líneas → X |
| ThemeIcon | `dark` | sol con rayos → luna |
| EyeIcon | `closed` | ojo abierto → párpado cerrado con pestañas |
| LockIcon | `unlocked` | candado cerrado → abierto (el arco sube y gira) |
| VolumeIcon | `muted` | altavoz con ondas → altavoz tachado |
| DownloadIcon | `done` | flecha hacia bandeja → check sobre bandeja |
| LayoutIcon | `rows` | cuadrícula 2×2 → dos filas |
| AlignIcon | `align: 'left'\|'center'\|'right'` | líneas que se deslizan a su alineación |
| MicIcon | `listening` | micrófono → barras de onda que se mueven |
| MessageIcon | `typing` | bocadillo → tres puntos que laten |

Props comunes: `size` (24), `strokeWidth` (1.5), `className`, y el resto de props de `<svg>`.

## Diseño de la API

```tsx
// src/components/ui/icons/index.ts
export { CopyIcon, PlayPauseIcon, MenuIcon, ThemeIcon, EyeIcon, LockIcon,
         VolumeIcon, DownloadIcon, LayoutIcon, AlignIcon, MicIcon, MessageIcon }

<CopyIcon copied={copied} />
<MicIcon listening={isRecording} size={20} />
```

Todos usan una base común `MorphingIcon` que pinta el `<svg>` (viewBox 0 0 24 24,
`fill="none"`, `stroke="currentColor"`, `strokeLinecap/Linejoin="round"`, `aria-hidden`).

## Cómo hacer el morph (sin librerías)

Elige la técnica más simple que dé buen resultado en cada icono:

1. **Interpolar puntos** (la principal). Define cada estado como lista de polilíneas con
   **el mismo número de puntos** en el mismo orden (A y B). Con un hook
   `useMorph(target: 0|1, duration = 350)` que anima un valor `t` con
   `requestAnimationFrame` y la curva de `kairos-ui-base`, calcula
   `lerp(a[i], b[i], t)` y genera el atributo `d` / `points`. Ideal para menú↔X,
   play↔pausa, alineación, cuadrícula↔filas.
2. **Trazo que se dibuja**: `stroke-dasharray` + `stroke-dashoffset` para que el check
   aparezca dibujándose (copiado, descarga hecha) y la raya de silencio cruce el altavoz.
3. **Transformaciones por grupo**: `transform` con `transform-box: fill-box` para que los
   rayos del sol giren y encojan mientras entra la luna (máscara con un círculo que se
   desplaza), o el arco del candado suba y rote.
4. **Bucle mientras está activo**: las barras del micrófono y los puntos del bocadillo
   laten con keyframes CSS solo mientras `listening`/`typing` es `true`.

Reglas:
- Si el estado cambia a mitad de animación, parte del valor actual (no saltes).
- Con movimiento reducido, cambio instantáneo.
- Nada de re-render de React por fotograma si puedes evitarlo: escribe el atributo en
  el nodo con una `ref` dentro del `rAF`.

## Dónde integrarlos en Kairos

- `src/components/chat/CodeBlock.tsx` y `ArtifactViewer.tsx`: `Copy`/`Check` → `CopyIcon`;
  `Download` → `DownloadIcon` con `done` un par de segundos tras guardar.
- `src/components/chat/ChatArea.tsx`: botón de copiar mensaje → `CopyIcon`.
- `src/components/chat/Composer.tsx` (línea del `<Mic>`): `MicIcon listening={grabando}`.
- `src/components/layout/Sidebar.tsx`: botón de abrir/cerrar barra → `MenuIcon`.
- Selector de tema en ajustes → `ThemeIcon`.
- Indicador de que la IA escribe → `MessageIcon typing`.

## Comprobar

- Página de prueba temporal (o historia en `/dev`) con los 12 iconos y un botón por
  icono; pulsar varias veces seguidas no debe dar saltos.
- Se ven nítidos a 16, 20 y 24 px, en claro y oscuro.
- `npm run build:check` sin errores.
