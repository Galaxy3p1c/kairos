# Skills de interfaz para Kairos

Skills para añadir a Kairos una colección de componentes de interfaz. Están
inspiradas en lo que se ve en el catálogo de kobra.systems, según una grabación
de pantalla. **No contienen ni copian su código**, que es de pago. Cada skill
describe el comportamiento que hay que conseguir y cómo construirlo desde cero
con lo que Kairos ya usa (React 18, Tailwind con los tokens de `src/index.css`,
lucide-react, zustand y Tauri).

Cada carpeta lleva un `SKILL.md` (frontmatter `name` y `description` + instrucciones),
el mismo formato que leen Claude Code y la pantalla **Skills** de Kairos.

| Skill | Qué añade |
|---|---|
| `kairos-ui-base` | Reglas comunes: tokens, movimiento, modo oscuro, accesibilidad, dónde va cada archivo. **Léela antes que las demás.** |
| `morphing-icons` | Iconos que se transforman en su siguiente estado (copiar→hecho, play↔pausa, menú↔cerrar…). |
| `toast-stack` | Avisos apilados con progreso, promesas y acciones (sustituye al `Toast.tsx` actual). |
| `command-menu` | Menú de comandos rápido y anidado (⌘K / Ctrl+K). |
| `chat-ui` | Mensajes, entrada de chat, texto que llega token a token, citas en línea y versiones de un mensaje. |
| `agent-ui` | Lista de tareas, cascada de trazas, tarjeta de plan, tarjeta de pregunta y documento junto al chat. |
| `generative-ui` | Tarjetas que el modelo genera: tiempo, conversión, productos, mapa, imagen que se forma, gráfico y tabla. |
| `content-blocks` | Bloque de código con diff, adjunto, fila, avatares, insignia, teclas, marcador, galería y visor. |
| `motion-catalog` | Lo visto en beui.dev (texto y números animados, tabs, menús, árbol de archivos, formularios…) y dónde encaja en Kairos. |
| `ui-effects` | Puntos de semitono, QR con onda, tarjeta que se inclina, sonidos de interfaz, OTP y menú de navegación. |

## Cómo usarlas

- **Con Claude Code:** ya están en `.claude/skills/` del repositorio; se cargan solas al trabajar aquí.
  Pide, por ejemplo: «implementa la skill morphing-icons».
- **En Kairos:** pantalla Skills → Instalar → elige la carpeta de una skill (cada una por separado).

Orden recomendado: `kairos-ui-base` → `morphing-icons` → `toast-stack` → `chat-ui` →
`agent-ui` → `command-menu` → `content-blocks` → `generative-ui` → `ui-effects`.
