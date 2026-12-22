# Cosas a corregir

Fallos y mejoras vistos al probar Kairos en la app real. Cada punto dice dónde se vio y dónde está el código.

**22-12-2026: los 11 puntos están corregidos en el código.** Pasan las pruebas automáticas y una simulación de la
interfaz; falta comprobarlos en la app real con un modelo (ver «Por comprobar» al final).

Causas reales, que corrigen lo apuntado abajo:

- **Respuesta que se para, ✗ al escribir archivos y `cat` por terminal**: causa probable común. Kairos pedía como mucho
  8.192 tokens por respuesta y no miraba si se había cortado; los argumentos rotos se ejecutaban como vacíos.
  Ahora el límite depende del modelo (hasta 32.000), se detecta el corte, una respuesta vacía se reintenta una vez,
  una llamada con argumentos rotos no se ejecuta, y si aun así queda a medias sale un aviso con «Continuar».
- **Salto a Chat**: «Volver al chat» de Configuración llevaba siempre a Chat. ⌘K no lo hacía desde Kairos Code.
  Ahora la vista sigue el modo de la conversación abierta.
- **Mensaje duplicado**: tras un envío fallido el mensaje queda guardado y al reescribirlo salen dos. Ahora hay «Reintentar».

## Interfaz

- [x] **El nombre del modelo pisa el botón de al lado.**
  Con nombres largos («Nemotron 3 Nano Omni 30b A3b Reasoning») el selector se monta sobre «Plantillas».
  Limitar el ancho del botón entero y cortar con puntos suspensivos.
  · Visto: prueba de vibe coding, 21-12-2026. · Código: `src/components/chat/ModelPicker.tsx` (línea 73, `max-w-[220px]` solo en el texto).

- [x] **«22 k este mes» se parte en tres líneas.**
  El indicador de uso no cabe en la barra inferior y se rompe; debería quedarse en una línea (`whitespace-nowrap`) o acortarse.
  · Visto: misma prueba. · Código: `src/components/chat/UsageIndicator.tsx` (líneas 245–301).

- [x] **El mensaje del usuario sale dos veces** (uno sin punto final y otro con punto).
  Pendiente de confirmar: si el primer envío dio error, el mensaje queda guardado y al reenviar se duplica.
  Si no hubo error, es un fallo del envío. Revisar qué pasa con el mensaje guardado cuando la respuesta falla.
  · Visto: prueba de vibe coding. · Código: `src/utils/sendMessage.ts` (`onError`) y `prepare` en `src-tauri/src/commands/messages.rs`.

- [x] **No aparece «Pensar» con modelos de OpenRouter que razonan pero no están en la lista** (p. ej. Nemotron … Reasoning),
  aunque su razonamiento sí se muestra («Pensó 11 s»). Usar `supported_parameters` de la lista de modelos de OpenRouter
  en vez de adivinar por el nombre.
  · Código: `src/utils/thinking.ts` y `openai_reasons` en `src-tauri/src/providers.rs`.

- [x] **Los mensajes del usuario pierden los saltos de línea de las listas.**
  Un prompt con requisitos numerados (1., 2., 3…) se ve como un único párrafo corrido.
  Mantener los saltos de línea y las listas tal cual en la burbuja del usuario.
  · Visto: segunda prueba con prompt detallado, 21-12-2026. · Código: cómo se pinta el texto del usuario en `src/components/chat/ChatArea.tsx`.

- [x] **La respuesta se para sin error después de una herramienta.**
  Tras «Listar carpeta» el turno se cerró: sin más herramientas, sin texto final, sin archivos y sin aviso.
  Kairos debería mostrar que la respuesta quedó incompleta (y ofrecer continuar o reintentar) en vez de quedarse en silencio.
  Comprobar si el modelo devolvió una respuesta vacía tras la herramienta, y registrar el motivo de fin en el log.
  · Visto: segunda prueba con prompt detallado, 21-12-2026. · Código: el bucle de herramientas en `run_turn` (`src-tauri/src/commands/messages.rs`).

- [x] **La vista cambia a Chat mientras una sesión de Kairos Code sigue trabajando.**
  Pasa con ⌘/Ctrl+K (la búsqueda fuerza la vista Chat) y con el clic en «Chat» del menú. El trabajo sigue en la
  conversación de código (el modo lo decide la conversación, no la vista), pero la pantalla confunde y el composer
  parece de chat. Mantener la vista de la conversación mientras hay respuesta en curso, y que la búsqueda no cambie de vista.
  · Visto: vídeo de la segunda prueba, 21-12-2026, sin haber pulsado ⌘K ni el botón «Chat».
  · Descartado en el código: ningún cambio automático durante una respuesta; el atajo de ⌘K exige la tecla modificadora;
    el evento `quick-ask` se ignora mientras hay respuesta en curso.
  · Pendiente: la ventana rápida (⌥ Espacio) comparte almacenamiento con la principal. Revisar si su estado (`currentView: chat`)
    llega a la ventana principal al cambiar de ventana o al reabrirla.
  · Código: `src/hooks/useShortcuts.ts` (líneas 31–47 y 84–93), `src/components/layout/Sidebar.tsx` (línea 151), `src-tauri/src/commands/window.rs`.

## Instrucciones al modelo

- [x] **Pregunta demasiado en decisiones técnicas que podría tomar solo.**
  Ante «hazme una app de gastos» preguntó backend y framework, sin opciones. Para pedidos vagos debería
  elegir algo razonable (p. ej. HTML/JS estático) y decirlo; preguntar solo si falta un dato que únicamente sabe el usuario.
  Pedirle también que dé opciones al preguntar.
  · Código: `HONESTY_ASK` en `src-tauri/src/commands/messages.rs` (línea 473).

- [x] **En modo plan promete comprobaciones que no puede hacer.**
  «Abrir index.html en el navegador» (no tiene navegador) o «npx eslint» (no está en el proyecto).
  Pedir que en «Cómo lo comprobaré» solo ponga lo que puede hacer con sus herramientas y diga qué debe probar el usuario.
  · Código: `PLAN_PROMPT` en `src-tauri/src/commands/messages.rs` (línea 463).

## Estados del agente

- [x] **«Pensando» aparece mientras el modelo escribe un archivo.**
  Al generar `index.html` el modelo tarda mucho, y Kairos lo muestra como «Pensando 82 s». En realidad está generando
  el contenido de la herramienta. Separar en estados: **Pensando** (solo razonamiento), **Escribiendo archivo** (con líneas o
  caracteres que llevan), **Ejecutando** (herramienta en marcha) y **Revisando resultados** (vuelve al modelo).
  · Visto: vídeo IMG_0428, 21-12-2026. · Código: `src/components/chat/Thinking.tsx` y los eventos de `StreamEvent` en `messages.rs`.

- [x] **El modelo escribe archivos con `cat` por terminal en vez de con la herramienta de escribir.**
  Usó `run_command` con un heredoc, con el problema de escapar comillas dentro de JSON. Revisar si el prompt de código
  deja claro que para escribir archivos debe usar la herramienta de escritura, y si el modo plan lo bloquea.
  · Visto: vídeo IMG_0428. · Código: `CODE_PROMPT` en `messages.rs`.

## Funciona bien (comprobado en la app real)

- Razonamiento plegado («Pensó 11 s»).
- Tarjeta de pregunta y composer en modo respuesta.
- Modo plan: botón «Plan» activo y placeholder de plan.
- Color de acento elegido por el usuario aplicado en toda la interfaz.
- Saldo de OpenRouter y tokens del mes en la barra.

## Por comprobar en la app real

- [ ] Repetir la segunda prueba (prompt detallado) con Nemotron: que no se pare y que escriba con la herramienta de archivos.
- [ ] Ver «Escribiendo index.html… N caracteres» mientras escribe y que «Pensó N s» no incluya ese tiempo.
- [ ] Entrar en Configuración durante una sesión de Kairos Code y volver.
- [ ] Que con un pedido vago elija algo sencillo en vez de preguntar por el framework.

## Pendiente (visto al revisar, anterior a estos cambios)

- [ ] Escribir mientras responde otra conversación reemplaza el mensaje que ya estaba en cola (`handleSend` en `Composer.tsx`).
- [ ] En la última de las 25 rondas de herramientas se envía el historial sin definir herramientas; confirmar que Anthropic lo acepta.
