---
name: content-blocks
description: >-
  Piezas de contenido para Kairos: bloque de código con diff resaltado, adjunto de archivo
  compacto, fila de lista con acción, grupo de avatares, insignia de estado, teclas de
  atajo (Kbd), marcador de estado en línea de tiempo, galería de imágenes justificada con
  zoom y visor a pantalla completa (lightbox), vídeo con barra esmerilada y carrusel.
  Úsala al mostrar archivos, imágenes, atajos o estados en la app.
---

# Bloques de contenido

Lee antes `kairos-ui-base`. Ponlos en `src/components/ui/` salvo que se diga otra cosa.

## Piezas

### Code Block — «Highlighted code, or a diff of it»
Código con líneas eliminadas en rojo suave (`-`) y añadidas en verde (`+`).
Kairos ya tiene `CodeBlock.tsx` (shiki) y `DiffView.tsx`. Unifica: `CodeBlock` acepta
`diff?: { before: string; after: string }` o lenguaje `diff`, y pinta el fondo de línea
con `danger/10` y `success/10` y el signo en el margen. Botón copiar con `CopyIcon`.

### Attachment — «A compact file attachment»
Icono por tipo (PDF rojo, Word azul…), nombre y «PDF · 2.4 MB». Úsalo en los adjuntos del
compositor y en los mensajes enviados (`Composer.tsx`, `src/utils/images.ts`).

### Item — «A row for lists and settings»
Fila con icono del archivo, título, subtítulo («Actualizado hace 2 horas») y acción
(corazón/estrella) a la derecha. Úsala en la lista de skills, conectores y proyectos.

### Avatar group
Avatares superpuestos con borde del color del fondo y un «+2» final. Amplía
`src/components/ui/Avatar.tsx` con `<AvatarGroup max={4}>`.

### Badge — «A compact status or category label»
Píldoras «🕓 Queued» y «v2.4.0»: borde fino, texto pequeño, icono opcional; variantes
`neutral|success|warning|danger|accent`. Úsala para versiones, estados de MCP y skills.

### Kbd — «Keyboard input and shortcut hints»
Teclas con relieve (⌘, K): fondo claro, borde y sombra inferior que simula la tecla; al
pulsar el atajo real se «hunde» 1 px. `mod` se pinta ⌘ en macOS y Ctrl en el resto
(`@tauri-apps/plugin-os`). La usa `command-menu`.

### Marker — «A labeled point or status marker»
Línea de tiempo con separador «Hoy», fila con check azul «Tests pasados en 18 s» y fila
con spinner «Compilando». Úsala para el historial de ejecución en modo código.

### Image Gallery — «Justified photos with a ripple zoom»
Fotos en filas justificadas (todas las filas del mismo ancho, alturas ajustadas por
proporción). Al pasar el ratón, la foto crece un poco y las vecinas se apartan en onda.
Úsala cuando una respuesta tenga varias imágenes.

### Lightbox — «A photo that opens full screen»
Clic en una imagen → se amplía desde su posición (técnica FLIP) a pantalla completa con
fondo oscurecido; Esc o clic fuera la devuelve a su sitio. Flechas para pasar.

### Video — «A player with a frosted control bar»
Reproductor con barra de controles translúcida (`backdrop-blur`) que aparece al mover el
ratón; play con `PlayPauseIcon`.

### Carousel — «Content you swipe through»
Scroll horizontal con `scroll-snap`, puntos indicadores que se estiran en el activo y
arrastre con ratón. (En el catálogo usaban Embla; aquí, sin librería.)

## Comprobar

- Cada pieza en claro/oscuro y con teclado. `npm run build:check` pasa.
