---
name: agent-ui
description: >-
  Componentes para mostrar el trabajo de un agente en Kairos (sobre todo en Kairos Code):
  lista de tareas con progreso, cascada de trazas (timeline de herramientas), tarjeta de
  plan para aprobar, tarjeta de pregunta que el agente necesita respondida y documento
  con fuentes junto al chat. Úsala al tocar ToolCalls, la aprobación de herramientas,
  el modo código o cualquier vista del progreso del agente.
---

# Interfaz de agentes

> **Ya hecho en Kairos (0.1.13):** Task List (herramienta `update_tasks` en Kairos Code,
> `src/components/chat/TaskList.tsx`, se pinta una vez por respuesta en su última versión),
> texto de estado que brilla (`src/components/chat/Thinking.tsx`) y el modo plan con la
> tarjeta «Plan listo» (`PlanReadyCard` en `ChatArea.tsx`). **0.1.14:** Question Card con la
> herramienta `ask_user` (`QuestionCard.tsx`; pausa la respuesta hasta que el usuario elige una
> opción o escribe, también desde la barra de mensajes). Pendiente: cascada de trazas,
> `propose_plan` como herramienta propia y el documento junto al chat.

Lee antes `kairos-ui-base`. Archivos clave: `src/components/chat/ToolCalls.tsx`
(herramientas, aprobación, deshacer), `ChatArea.tsx`, `CodeWelcome.tsx`,
`src/types/index.ts` (`ToolCall`, `ToolResult`, `ToolApprovalRequest`).

## 1. Task List — «A task list an agent works through»

Vista: cabecera «Tasks» con contador «1/4» y flecha para plegar. Filas con círculo de
estado: hecho (check, texto tachado y atenuado), en curso (círculo con anillo y «40%» a
la derecha), pendiente (círculo vacío), y las últimas medio difuminadas.
Props: `tasks: Task[]` (obligatorio), `title = 'Tasks'`, `defaultOpen = true`, `className`.

En Kairos:
- Herramienta nueva para el modelo `update_tasks({ tasks: {id, title, status:
  'pending'|'in_progress'|'done', progress?}[] })` (en Rust, junto a las demás, sin
  efectos: solo devuelve ok) que el frontend dibuja como `<TaskList>` **fijado encima del
  compositor** mientras la respuesta está en curso. Título «Tareas».
- Transiciones: el check se dibuja, el texto se tacha con una línea que crece, la fila
  en curso tiene un anillo que gira lento.

## 2. Trace Waterfall — «An agent run on one timeline»

Filas (icono de herramienta + nombre) con barras horizontales en un eje de tiempo común,
como una cascada de red: cada barra empieza cuando empezó la llamada y mide lo que duró;
una línea vertical marca «ahora».
En Kairos: guarda `startedAt`/`endedAt` en cada `ToolCall`. Botón «Cronología» en el
bloque de herramientas de una respuesta que alterna entre la lista actual y la cascada.
Colores por tipo (búsqueda, archivo, comando, MCP); error en `danger`. Tooltip con duración.

## 3. Plan Card — «A plan an agent is asking to run»

Pasos como puntos unidos por una línea; el agente propone y el usuario aprueba.
En Kairos Code: herramienta `propose_plan({ steps: string[] })` que se muestra como
tarjeta con los pasos numerados y botones «Aprobar», «Editar», «Rechazar». Reutiliza el
flujo de `respondToolApproval`. Al ejecutarse, cada punto se rellena en orden.

## 4. Question Card — «A question an agent needs answered»

Burbuja de pregunta con un indicador del agente (punto de color) y debajo **chips de
respuesta** con icono.
En Kairos: herramienta `ask_user({ question, options: {label, description?}[],
allowOther })` que pausa la respuesta, muestra la tarjeta y devuelve la elección. Teclas
1–9 eligen opción; «Otra» abre un campo de texto.

## 5. Document Agent — «A sourced draft beside its chat»

Documento («Launch plan» + párrafos) a la derecha, chat a la izquierda; el agente lo va
escribiendo con fuentes.
En Kairos: `ArtifactViewer.tsx` ya abre un panel lateral. Añade el tipo «documento»
editable (Markdown) donde el modelo escribe con streaming y los cambios nuevos se
resaltan un momento; las fuentes usan las citas de `chat-ui`.

## 6. Estado de lectura / «Reading the incident call»

Línea de estado del agente con texto que **brilla** (degradado que recorre el texto)
mientras trabaja: «Leyendo `App.tsx`…», «Buscando en la web…». Úsala como cabecera del
bloque de herramientas en curso. Sin brillo con movimiento reducido.

## Comprobar

- En modo código, pedir una tarea de varios pasos: aparece la lista de tareas y avanza.
- La cascada cuadra con las duraciones reales.
- Rechazar un plan para la ejecución; `ask_user` espera y continúa con la respuesta.
- `npm run build:check` y `cargo check` (en `src-tauri`) pasan.
