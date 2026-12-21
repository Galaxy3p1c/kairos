---
name: chat-ui
description: >-
  Mejora la conversación de Kairos con piezas de chat: burbujas de ambos lados,
  mensaje estructurado (autor, hora, avatar), entrada de chat, historial que agrupa
  preguntas, texto que llega token a token con fundido, citas de fuentes en línea y
  redactor con versiones de tono (suave, firme, directo). Úsala al tocar ChatArea,
  Composer, MarkdownRenderer o cómo se muestran las respuestas y las fuentes.
---

# Piezas de chat

Lee antes `kairos-ui-base`. Archivos clave: `src/components/chat/ChatArea.tsx`,
`Composer.tsx`, `MarkdownRenderer.tsx`, `src/utils/sendMessage.ts`.

## Qué se vio en el vídeo (y qué hacer en Kairos)

### 1. Conversation — «Messages from both sides of a chat»
Burbuja azul a la derecha (usuario) y burbuja gris a la izquierda (respuesta), con
esquinas redondeadas y la esquina del lado del hablante menos redonda.
- En Kairos: opción en Ajustes → Apariencia «Estilo de mensajes: Burbujas / Documento»
  (el actual es «Documento»). Las burbujas usan `accent` / `surface`.

### 2. Message — «A structured conversation message»
Avatar, nombre y hora encima («Maya · 9:41»), mensaje debajo.
- En Kairos: cabecera discreta con el modelo que respondió y la hora, visible al pasar
  el ratón; reutiliza `UserAvatar`.

### 3. Streaming Text — «A reply arriving a token at a time»
Las palabras nuevas aparecen con un **fundido corto** (y un leve desenfoque que se va)
en vez de saltar.
- En Kairos: el streaming ya agrupa trozos por fotograma (ver 0.1.9 en `PLAN.md`).
  Envuelve solo **la cola recién llegada** en un `<span class="stream-fade">` (opacity
  0→1, blur 2px→0, 250 ms). No re-animes texto antiguo ni rompas el Markdown: aplica el
  fundido al último bloque de texto plano. Desactivado con movimiento reducido.

### 4. Inline Citations — «Sources cited inside a reply»
Una «píldora» con el nombre de la fuente (logo + «Wikipedia») pegada a la frase. Al
pasar el ratón sale una tarjeta con miniatura, sitio y título. Prop `sources: array`.
- En Kairos: cuando `web_search`/`fetch_url` devuelven fuentes, guárdalas en el mensaje
  (`sources: { id, title, url, site, favicon?, image? }[]`) y pide al modelo que cite con
  `[n]`. `MarkdownRenderer` transforma `[n]` en `<Citation source=… />`. Al final de la
  respuesta, fila compacta «Fuentes» con todas. Clic abre con `plugin-opener`.

### 5. Composer — «A message in versions»
Pestañas «Soft · Firm · Direct» encima de un borrador («To: Sam Carter …»); al cambiar
de pestaña el texto se reescribe con otro tono, con transición.
- En Kairos: acción en el compositor «Reescribir» con tonos **Suave / Firme / Directo**
  (y «Más corto»). Genera las versiones con el modelo actual, muestra pestañas y el
  texto cambia con fundido cruzado. «Usar esta» lo deja en el compositor.

### 6. Chat Input — «A composer for prompting an agent»
Campo redondeado con botón circular de enviar (flecha) que se activa al escribir.
- En Kairos: `Composer.tsx` ya existe; aplica el pulido: botón enviar que pasa de
  atenuado a `accent` con escala suave, y que se transforma en «parar» (cuadrado)
  mientras responde (con `morphing-icons` si está).

### 7. Chat History — «A chat that gathers your questions»
Lista vertical con solo tus preguntas como chips a la derecha.
- En Kairos: mini-índice a la derecha de conversaciones largas con tus preguntas;
  clic hace scroll a ese mensaje. Se oculta si hay menos de 4 preguntas.

## Comprobar

- Conversación larga en streaming: sin tirones, el fundido solo afecta a lo nuevo.
- Búsqueda web con fuentes → citas clicables y tarjeta al pasar el ratón.
- Reescribir en 3 tonos y usar una versión.
- `npm run build:check` pasa.
