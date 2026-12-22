# Plan de Kairos

## 0.1.14

- [x] **Kairos pregunta en vez de inventar.** Herramienta `ask_user`: cuando le falta información que solo
  sabe el usuario o la petición es ambigua, pausa la respuesta y muestra una tarjeta «Kairos necesita saber»
  con opciones y respuesta libre (también se contesta escribiendo en la barra de mensajes). Además, en todas
  las conversaciones se le pide decir que no sabe algo en vez de suponerlo.
- [x] Detalles de beui.dev: el estado de «pensando» cambia con efecto *scramble*, los tokens de cada respuesta
  ruedan como un contador, el cambio de tema se revela en círculo desde donde pulsas, la pestaña activa de
  Ajustes tiene un fondo que se desliza y el menú contextual de la barra lateral crece desde el puntero.
- [x] Skill `motion-catalog` con el resto de ideas del vídeo y dónde encajan.

## 0.1.13

- [x] **Indicador de «pensando» más limpio.** Una sola línea con tres puntos y texto que brilla
  (sin la burbuja ni el spinner que se repetían en cada ronda de herramientas); dice «Revisando resultados»
  después de usar herramientas y «Planificando» en modo plan. Fuera el «Generando…» de la barra inferior.
- [x] **Lista de tareas.** En Kairos Code el modelo llama a `update_tasks` en peticiones de 3 o más pasos;
  se ve una tarjeta «Tareas» con progreso que se actualiza en su sitio (una sola por respuesta).
- [x] **Modo plan** (Kairos Code): botón «Plan» en la barra inferior, Mayús+Tab o `/plan`. Investiga sin poder
  editar archivos (los comandos siempre piden permiso), propone el plan con su lista de tareas y ofrece
  «Ejecutar plan» o «Seguir ajustando».
- [x] **Menos lecturas repetidas.** Prompt de Code nuevo (no re-explorar, no releer lo que ya tiene),
  estructura del proyecto en las instrucciones, `search_files` para localizar código y `read_file` con
  `offset`/`limit`. En modo ahorro ya no se pliegan los resultados del turno anterior.
- [x] **Modo ahorro y estilo de respuesta sin pisarse:** el estilo es del chat y el modo ahorro solo de
  Kairos Code (ajustes, barrita de contexto, `/estilo` y `/ahorro`).
- [x] Detalles del vídeo: iconos de copiar/descargar que se transforman, avisos apilados con estado de carga.
- [x] Skills de interfaz del proyecto en `.claude/skills/` (versionadas).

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

### Además (hechas; falta probarlas en la app real)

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

- [x] **Compilación de Mac Intel en máquinas Intel.**
  En la 0.1.8 GitHub canceló la de Mac Intel por falta de máquinas Apple Silicon (`macos-latest`).
  Hecho: `x86_64-apple-darwin` también usa `macos-15-intel` en `.github/workflows/release.yml`.

## 0.1.10

### Arreglos: contexto y precio de los tokens

- [x] **La barrita de contexto marcaba mal.**
  - Solo se actualizaba al terminar la respuesta: ahora también con cada ronda de herramientas.
  - Tras compactar marcaba 0 % y, con proveedores que no informan del uso, siempre 0 %: ahora
    se estima con el resumen, los mensajes posteriores y las instrucciones (se marca con «≈»).
  - Lo escrito después de la última respuesta (mensajes detenidos, resultados) no contaba.
  - El reparto «instrucciones y herramientas» se perdía al reiniciar: se guarda con cada respuesta.
  - «Contexto actual» del panel de uso tomaba la llamada que resumió (toda la conversación).
  - Claude de la familia 5 y Opus/Sonnet 4.6+ tienen 1M de contexto (antes 200k para todos).
- [x] **Autocompact a los 175 000 de 200 000 tokens** (ajustable; en contextos menores, al 87,5 %).
  Límite de contexto por defecto: 200k. Si dentro de un mismo turno (muchas herramientas) se
  llega al umbral, se pliegan los resultados antiguos para poder terminar el trabajo.
- [x] **Precio de los tokens.** Tabla de precios (Anthropic, OpenAI, Gemini, DeepSeek; Ollama
  gratis; OpenRouter informa el coste real), caché incluida. Coste por respuesta en el chat,
  por conversación, hoy y este mes; precio propio por modelo editable en «Uso y límites».
- [x] La hora ya no va en el system prompt (solo la fecha): cambiaba en cada mensaje y anulaba
  la caché de prompts de todo el historial. OpenAI y Gemini informan de los tokens en caché.

### Modo ahorro (Ajustes, `/ahorro` o desde la barrita de contexto)

Basado en la skill caveman («di menos, lee menos»):
- [x] Voz caveman en español: la respuesta primero, sin relleno; código, comandos y errores literales.
- [x] Resultados de herramientas de turnos anteriores plegados (principio + líneas de error);
  salidas de más de 12 000 caracteres recortadas (principio, final y errores).
- [x] Leer solo lo necesario y no repetir lecturas; sin la llamada extra para el título.
- [x] Resúmenes de compactación más densos.

## 0.1.11

- [x] **Cuervo posado en la barra de escribir, con más vida.**
  - Tranquilo: de frente, parpadea y sigue el cursor con los ojos; si el cursor se acerca, se gira a mirarlo.
  - De vez en cuando se da un paseo por el borde de la barra (de perfil, moviendo las patas).
  - Mientras Kairos responde: de perfil, escribiendo con una pluma sobre la barra (va dejando tinta).
  - Animación fluida a los fps de la pantalla: giro animado, pupilas que se deslizan, inclina la cabeza hacia el cursor, se balancea al andar, se inclina al escribir y da un saltito al aterrizar.
  - Respeta «reducir movimiento» del sistema (no anda ni se anima).

## 0.1.12

- [x] **Kairos Code organizado por proyectos.**
  - La barra lateral agrupa las sesiones por proyecto (carpeta), el actual primero y abierto; «+» en cada proyecto para una sesión nueva en él.
  - Al entrar en Kairos Code sale la bienvenida: arriba, «Estabas trabajando en…» para seguir; debajo, en qué proyecto trabajar. Si no lo cambias, se queda el último.
  - Barra superior con el proyecto y la sesión en la que estás.
- [x] **El chat ya no trabaja con carpetas ni edita archivos**: eso es de Kairos Code. `/proyecto`, `/init`, `/memory`, `/review` y `@archivo` solo en Kairos Code.

## 0.2.0

Hecho; falta probarlo en la app real con cada proveedor.

- [x] **PDF en el chat.**
  - Anthropic recibe el PDF como bloque `document`; Gemini, como `inline_data`; OpenAI y OpenRouter, como parte `file`.
  - Ollama y servidores compatibles: Kairos extrae el texto del PDF (`src-tauri/src/pdf.rs`, sin dependencias nuevas:
    flate2 ya venía con Tauri). Si es un escaneo y no hay texto, se le dice al modelo que no lo invente.
  - Ficha con el nombre y el número de páginas en la barra y en el mensaje; límite de 10 MB y aviso si pasa de 100 páginas.
  - El contexto cuenta ~1 800 tokens por página.

- [x] **Pensamiento extendido.**
  - Botón «Pensar» junto al selector de modelo (solo en modelos que lo admiten) y `/think` (`/pensar`).
  - Anthropic: `thinking: adaptive` + `effort` en Claude 4.6 y posteriores; `budget_tokens` en 3.7–4.5; sin `temperature`
    con razonamiento ni en Claude 4.7+. Los bloques firmados se guardan y se devuelven tal cual (también entre herramientas).
  - Gemini 2.5/3: `thinkingConfig` con `includeThoughts`. OpenAI (o-series, GPT-5): `reasoning_effort`;
    OpenRouter: `reasoning`. Se muestra también el razonamiento de DeepSeek/vLLM/Ollama (`reasoning_content`).
  - El razonamiento se ve en directo y se pliega en «Pensó 12 s» al empezar la respuesta; se guarda con el mensaje.
  - Cuenta en el uso (tokens de salida) y en la estimación del contexto.

- [x] **Proyectos (como los Proyectos de Claude).**
  - Sección «Proyectos» en el menú lateral del chat: cada proyecto se despliega con sus conversaciones;
    «+» para una conversación nueva dentro y lápiz para editarlo. `/proyecto` en el chat.
  - Cada proyecto tiene nombre, descripción, instrucciones y archivos de conocimiento (texto, código, PDF, imágenes).
    Las instrucciones y los textos van en el system prompt (se aprovecha la caché); los PDF e imágenes, al principio de la conversación.
  - «Mover a proyecto» en el menú de cada conversación; al borrar un proyecto sus conversaciones vuelven a Recientes.
  - Encaje con Kairos Code: los proyectos son del chat y en Code manda el `KAIROS.md` de la carpeta;
    un proyecto puede importar las instrucciones de un `KAIROS.md` (o `CLAUDE.md`/`AGENTS.md`).

## 0.2.1

Fallos vistos al probar la 0.2.0 en la app real (detalle en `cosas a corregir.md`). Falta comprobarlos con un modelo real.

- [x] Respuestas cortadas o vacías: se detectan, se reintentan una vez y se avisa con «Continuar». Límite de salida según el modelo.
- [x] Una herramienta con argumentos cortados no se ejecuta.
- [x] Estados separados: pensando, escribiendo (con caracteres), ejecutando y revisando.
- [x] Volver de Configuración a la vista de la conversación abierta; «Reintentar» tras un envío fallido.
- [x] Barra inferior en una línea, saltos de línea en los mensajes propios y «Pensar» según OpenRouter.
- [x] El modelo pregunta solo lo necesario y no promete comprobaciones que no puede hacer.
