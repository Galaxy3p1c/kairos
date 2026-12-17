# Plan de Kairos

## 0.1.6 (parche solo para Windows)

- [x] **Windows: que no se abra una terminal al abrir Kairos.**
  Al iniciar la app en Windows aparece también una ventana de consola negra.
  - Causa: a `src-tauri/src/main.rs` le falta la marca de app con ventana, así que
    Windows la trata como un programa de consola.
  - Arreglo: añadir al principio de `src-tauri/src/main.rs`:
    ```rust
    #![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
    ```
    (solo en las compilaciones de release; en desarrollo se mantiene la consola para ver los logs).
  - Revisar también que los comandos que lanza Kairos (herramienta de ejecutar comandos,
    servidores MCP por stdio) no abran ventanas de consola sueltas: en Windows hay que
    crearlos con `CREATE_NO_WINDOW` (`std::os::windows::process::CommandExt::creation_flags(0x0800_0000)`).
  - Comprobar: instalar el `setup.exe` en Windows, abrir Kairos y ver que solo aparece su ventana;
    usar una herramienta de comandos y un conector MCP y ver que tampoco salen consolas.

## 0.1.7

- [x] API key en todos los proveedores (opcional en Personalizado y Ollama) y edición
  de nombre, API key y Base URL de los proveedores ya creados.
- [x] Apple Silicon se compila en un Mac Intel de GitHub (las máquinas Apple Silicon
  cancelaban el trabajo por falta de capacidad).

## 0.1.8

- [x] Barrita de contexto de 3 colores (conversación, instrucciones y herramientas, libre)
  junto a la barra de prompts, con panel al pulsarla.
- [x] Los chats anteriores cargan aunque otra conversación esté respondiendo
  (antes se quedaban vacíos, sobre todo en Kairos Code); aviso de carga y Reintentar.
- [x] Parar y Esc detienen la conversación que responde, no la abierta.

## 0.1.9 (en planificación)

Nada de esto está implementado todavía.

### Prioridad: arreglos (hechos)

- [x] **El scroll va a tirones mientras la IA escribe.**
  - Causa: con cada trozo de texto que llega se lanza un `scrollIntoView({ behavior: 'smooth' })`
    del mensaje (`ChatArea.tsx`, componente `Message`) y además el contenedor tiene
    `scroll-behavior: smooth`, así que se encadenan decenas de animaciones de scroll por segundo.
    Encima, cada trozo vuelve a procesar todo el Markdown de la respuesta.
  - Arreglo: un solo seguimiento del final con `requestAnimationFrame` (sin animación suave mientras
    escribe), y **dejar de seguir si el usuario sube** para leer; botón «↓ Ir al final» para volver.
    Agrupar los trozos que llegan (actualizar el texto como mucho una vez por fotograma) y
    memorizar el Markdown de los mensajes que ya no cambian.

- [x] **No se puede escribir mientras la IA responde.**
  - Causa: la caja de texto está desactivada mientras hay una respuesta (`disabled={isStreaming}`
    en `Composer.tsx`).
  - Arreglo: dejar escribir siempre (y adjuntar, mencionar archivos, usar `/`). Mientras responde,
    Enter no envía: el botón muestra «Detener» y el mensaje queda listo para enviar al terminar
    (o con opción de ponerlo en cola y que se envíe solo cuando acabe).

- [x] **El dictado por voz no funciona.**
  - Causa: usa la API de voz del navegador (`webkitSpeechRecognition`), que no existe o falla dentro de
    la ventana de la app (WKWebView en macOS, WebView2 en Windows). Además falta en la app de Mac el
    permiso de micrófono (`NSMicrophoneUsageDescription`), así que macOS ni siquiera lo pide.
  - Arreglo: grabar el audio en la app y transcribirlo:
    - Con el proveedor si lo admite (OpenAI-compatible `/audio/transcriptions`, Gemini con audio).
    - Si no hay ninguno, avisar y sugerir el dictado del sistema (en Mac, pulsar dos veces Fn).
  - Añadir los permisos de micrófono (Mac) y mostrar mientras graba una onda / contador y botón para parar.

### Además (hechas salvo la compilación de Mac Intel; falta probarlas en la app real)

- [x] **Mascota más animada (el cuervo pixel art).**
  Hoy (`src/components/brand/RavenMascot.tsx` + `.raven-px` en `src/index.css`) solo da saltitos,
  aletea y parpadea con animaciones por pasos (`steps(1)`), siempre igual.
  - Animación más fluida: más fotogramas del sprite y transiciones suaves, sin perder el estilo pixel art.
  - Escenas en bucle, por ejemplo: el cuervo **tecleando en un ordenador** pequeño
    (pantalla con líneas de código que aparecen, teclas que se iluminan).
  - Reacciones según lo que pasa en la app:
    - Mientras Kairos responde: teclea más rápido / mira la pantalla.
    - Al ejecutar herramientas: algo acorde (lupa al buscar en la web, carpeta al leer archivos, terminal al ejecutar comandos).
    - Al terminar: pequeño gesto de "listo".
  - **Easter eggs aleatorios y poco frecuentes** relacionados con la app, por ejemplo:
    - Se toma un café, se duerme (zzz) si llevas rato sin escribir, picotea el cursor.
    - Lleva un gorrito en fechas señaladas (Navidad, Año Nuevo, Halloween).
    - Si pulsas varias veces sobre él, hace algo especial.
    - Reacciona a comandos concretos (`/compact` → aplasta papeles, `/review` → lupa, `/init` → construye algo).
  - Requisitos: respetar el color elegido y el tema claro/oscuro, `prefers-reduced-motion`
    (sin animación si el sistema lo pide), no tapar los menús de la barra, y que sea ligero (CSS/SVG, sin librerías pesadas).
  - Sitios donde aparece: pantalla de bienvenida (grande) y encima de la barra de prompts (pequeño).

- [x] **Buscar dentro de las conversaciones.**
  El buscador del menú lateral solo mira título y carpeta.
  - Buscar también en el texto de los mensajes (índice de texto completo de SQLite, FTS5).
  - Resultados con el fragmento donde aparece y, al abrirlos, saltar al mensaje y resaltarlo.
  - Desde el buscador del menú lateral y con ⌘K / `/resume`.

- [x] **Imágenes en el chat** (los PDF pasan a la 0.2.0).
  Hoy solo se entienden adjuntos de texto: el resto llega como «[Adjunto no soportado todavía]»
  (`prepare` en `src-tauri/src/commands/messages.rs`).
  - Imágenes (PNG, JPG, WebP, GIF) como bloques de imagen en Anthropic, Google y OpenAI-compatibles,
    solo si el modelo las admite (avisar si el modelo elegido no tiene visión).
  - Vista previa en miniatura en la barra y en el mensaje; pegar capturas con ⌘V.
  - Límite de tamaño y reducción de imágenes grandes para no gastar tokens de más.

- [ ] **Compilación de Mac Intel en máquinas Intel.**
  En la 0.1.8 GitHub canceló la de Mac Intel por falta de máquinas Apple Silicon (`macos-latest`).
  Pasar también `x86_64-apple-darwin` a `macos-15-intel` en `.github/workflows/release.yml`.

## 0.2.0 (en planificación)

- [ ] **PDF en el chat.**
  - Nativo en Anthropic y Gemini; en el resto, extraer el texto del PDF.
  - Miniatura con el nombre y el número de páginas; límite de tamaño.

- [ ] **Pensamiento extendido.**
  - Interruptor junto al selector de modelo (y `/think`) para que el modelo piense antes de responder.
  - Anthropic: extended thinking; Gemini: thinking budget; OpenAI: reasoning effort.
    Solo en modelos que lo admitan.
  - Mostrar el razonamiento plegado («Pensando…» / «Pensó 12 s») encima de la respuesta.
  - Que cuente en el contexto y en el uso de tokens.

- [ ] **Proyectos (como los Proyectos de Claude).**
  - Agrupar conversaciones del chat en proyectos con nombre.
  - Cada proyecto con sus instrucciones y archivos de conocimiento, que se añaden a todas sus conversaciones.
  - Sección en el menú lateral, crear y editar el proyecto, y mover conversaciones a él.
  - Kairos Code ya tiene algo parecido con `KAIROS.md`; que ambos encajen.
