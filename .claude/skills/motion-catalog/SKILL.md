---
name: motion-catalog
description: >-
  Catálogo de componentes animados vistos en beui.dev (texto animado, números que ruedan,
  loaders, botones con estado, tabs y sidebars con fondo deslizante, menús contextuales,
  árbol de archivos, dock, selects que se transforman, controles de formulario, alertas,
  carruseles…) traducidos a ideas concretas para Kairos. Úsala al buscar qué pulir
  visualmente en Kairos o al implementar cualquiera de esos componentes.
---

# Catálogo de movimiento (inspirado en beui.dev)

Lee antes `kairos-ui-base`. Igual que con kobra.systems: se reproduce **el comportamiento**,
nunca su código (es de pago en parte), sus textos ni sus recursos. Sin librerías nuevas
(beui usa Framer Motion; aquí, CSS + `requestAnimationFrame` + View Transitions).

## Ya hecho en Kairos (0.1.14)

| Del vídeo | En Kairos |
|---|---|
| Text Scramble («Inspecting the repository» → «Running the checks») | `useScramble` en `src/utils/motion.ts`; lo usa `ThinkingIndicator` al cambiar de estado. |
| Text Shimmer («Loading projects…») | `.shimmer-text` en `src/index.css`. |
| Number Animation (cifras que ruedan) | `RollingNumber` en `src/components/ui/RollingNumber.tsx` (tokens de cada respuesta). `useAnimatedNumber` para contar. |
| Theme Toggle (revelado en círculo) | `applyTheme` en `src/hooks/useSettings.ts` con View Transitions desde donde se pulsó. |
| Shared Layout Background | Fondo deslizante de la pestaña activa en `src/pages/Settings.tsx`. |
| Animated Context Menu | `.context-menu` en el menú de conversaciones de la barra lateral. |
| Animated Toast Stack | `src/components/ui/Toast.tsx` (ver `toast-stack`). |

## Ideas pendientes, por dónde encajan

**Texto y números**
- *Text Reveal / Wave Reveal* (palabras que suben con muelle y desenfoque): titular de bienvenida
  y de `CodeWelcome.tsx`.
- *Split-Flap* (tablero de aeropuerto): nombre del modelo al cambiarlo en `ModelPicker`.
- *Loaders* (spinner, puntos, barras, matriz de puntos, ASCII, porcentaje): elegir 2–3 propios
  para «compactando», «transcribiendo» y la descarga de la actualización.

**Botones y estados**
- *Download Button* con progreso dentro del botón («Descargando 98 %»): `UpdateBanner.tsx`
  (ya recibe `update-progress`).
- *Send Button* que pasa a «✓ Enviado»: al enviar desde la ventana rápida (`QuickAsk.tsx`).
- *Animated Badge* (En cola, En vivo, Indexando, Verificado, Pendiente, Bloqueado): estado de
  los servidores MCP en `Connectors.tsx` y `McpSettings.tsx`.
- *Action Swap* / *Expandable Control* / *Adaptive Stepper*: acciones de un mensaje que se
  expanden desde un solo botón.

**Navegación**
- *Animated Sidebar / Bounce Sidebar*: indicador deslizante del elemento activo en `Sidebar.tsx`
  (Chat, Code, Skills, Conectores).
- *File Tree*: panel del proyecto en Kairos Code con los archivos tocados en la respuesta
  marcados (encaja con `search_files` y los cambios de `ToolCalls.tsx`).
- *Animated Breadcrumb* (Workspace › Projects): ruta del proyecto en la barra de Kairos Code.
- *Dock* y *Tooltip* con dirección (arriba/abajo/izquierda/derecha): tooltips que entran desde
  su lado en `src/components/ui/Tooltip.tsx`.
- *Morphing Modal* (el panel cambia de altura al cambiar de contenido): `Modal.tsx`.
- *Tabs* con indicador deslizante: pestañas Uso/Código y las de Conectores.

**Formularios**
- *Switch*, *Checkbox* (con estado parcial), *Radio Group*: `src/components/ui/Switch.tsx`
  y ajustes.
- *Select / Morph Select / Combobox / Multi Select*: `Select.tsx` y el selector de modelos.
- *Input* con ojo para contraseñas y check de validación: claves de API en Onboarding y proveedores.
- *Color Picker* con círculos de acento: color de acento en Ajustes → Apariencia.
- *Range Slider* con marcas: porcentaje de compactado y tamaño de letra.
- *Wheel Picker* / *Date Picker*: no hacen falta ahora.

**Contenido**
- *Animated Alert* (Info/Éxito/Aviso/Error en línea, con «Reintentar»): errores de proveedor
  dentro del chat en vez de solo en un aviso.
- *Animated Collapsible / Bouncy Accordion*: bloques de herramientas y resúmenes compactados.
- *Activity* (lista con «Pull to refresh»): historial de uso en `UsageIndicator.tsx`.
- *Sortable List*: ordenar plantillas de prompts y conversaciones fijadas.
- *Image Viewer*, *Before/After Slider*, *Aspect Ratio*: comparar imágenes adjuntas.
- *Swipe Deck*, *Cylinder Carousel*, *Shader Background*, *Dynamic Island*: decorativos; solo
  si encajan en la bienvenida, sin gastar batería (pausar fuera de pantalla).

## No aplicar
- Banners de rebajas y bloques «Get Pro»: Kairos no muestra publicidad.
