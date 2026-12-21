---
name: command-menu
description: >-
  Añade a Kairos un menú de comandos rápido y anidado (paleta ⌘K / Ctrl+K) con búsqueda
  difusa, grupos, submenús, atajos de teclado visibles y acciones de la app (nuevo chat,
  cambiar modelo, abrir ajustes, buscar conversaciones, ejecutar skills). Úsala al tocar
  atajos globales (src/hooks/useShortcuts.ts) o la búsqueda de conversaciones.
---

# Menú de comandos (Command Menu)

Lee antes `kairos-ui-base`.

## Qué se vio en el vídeo

Una ventanita con un campo de búsqueda (lupa + texto «inv»), y debajo una lista filtrada
en vivo: «New invoice ⌘N», «Invite people ⌘I», «Inventory settings» (atenuado). Cada fila
tiene icono, texto y teclas a la derecha. La fila activa tiene fondo gris suave.
«A fast, nested command menu»: algunas filas abren un **submenú** dentro de la misma caja.

## Lo que hay ahora en Kairos

- `src/hooks/useShortcuts.ts`: Ctrl/⌘+K abre la barra lateral y enfoca la búsqueda de
  conversaciones (evento `kairos:focus-search`).
- `src/utils/slashCommands.ts`: comandos `/` del compositor (reutiliza sus acciones).

## Diseño

```
src/components/command/CommandMenu.tsx    // la caja (modal ligero)
src/components/command/commands.ts        // registro de comandos
src/stores/commandStore.ts                // abierto/cerrado, pila de submenús
```

```ts
interface Command {
  id: string
  label: string
  group?: string            // «Conversación», «Modelo», «Navegación»…
  icon?: LucideIcon
  shortcut?: string[]       // ['mod','N'] → se pinta con <Kbd> (content-blocks)
  keywords?: string[]
  disabled?: boolean
  run?: () => void | Promise<void>
  children?: () => Command[] | Promise<Command[]>   // submenú (p. ej. lista de modelos)
}
```

- `registerCommands(cmds)` desde cualquier parte; las páginas añaden los suyos.
- Comandos iniciales: nuevo chat, nuevo chat en modo código, buscar conversaciones
  (submenú con resultados), cambiar modelo (submenú de `useProviders`), cambiar tema,
  abrir Ajustes/Skills/Conectores, exportar/imprimir conversación, comandos `/` existentes.

## Comportamiento

- Ctrl/⌘+K abre el menú (sustituye al comportamiento actual; mantén «buscar
  conversaciones» como primer comando). Esc cierra o vuelve al menú anterior; Retroceso
  con el campo vacío también vuelve.
- Búsqueda difusa propia (sin librerías): puntúa coincidencia al inicio de palabra >
  subcadena > letras en orden; resalta las letras que coinciden.
- ↑/↓ mueven la selección (con bucle), Enter ejecuta, el ratón también selecciona.
- Entrar en un submenú: la lista se desliza a la izquierda y aparece una «migaja» con el
  nombre del padre arriba del campo. Altura de la caja animada al cambiar el número de filas.
- Los atajos mostrados son reales: un solo sitio declara el atajo y `useShortcuts` lo
  lee del registro.
- Accesibilidad: patrón combobox (`role="combobox"`, `aria-activedescendant`,
  `role="listbox"`/`option`).

## Comprobar

- Ctrl+K → escribir «mod» → Enter → submenú de modelos → elegir uno cambia el modelo.
- Esc vuelve atrás y luego cierra. Funciona igual en chat y en modo código.
- `npm run build:check` pasa.
