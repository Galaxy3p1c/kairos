---
name: kairos-ui-base
description: >-
  Reglas comunes para crear componentes de interfaz en Kairos (React + Tailwind + Tauri):
  tokens de color y espaciado, animaciones, modo oscuro, movimiento reducido, accesibilidad
  y dónde colocar los archivos. Úsala antes de implementar cualquiera de las skills de UI
  (morphing-icons, toast-stack, command-menu, chat-ui, agent-ui, generative-ui,
  content-blocks, ui-effects) o al crear un componente visual nuevo.
---

# Base de la interfaz de Kairos

Todas las skills de UI parten de estas reglas. Si una skill dice otra cosa, manda la skill.

## Origen y originalidad

Los componentes se inspiran en lo que se ve en un catálogo de pago (kobra.systems).
Se reproduce **el comportamiento**, nunca su código, sus textos ni sus recursos.
No instales paquetes `@kobra/*` ni copies fragmentos de su web. Escribe todo desde cero.

## Stack y dependencias

- React 18 + TypeScript, Tailwind 3, `lucide-react`, `zustand`, `clsx` + `tailwind-merge` (`cn` en `src/utils/helpers.ts`).
- **No añadas dependencias** sin preguntar. Las animaciones se hacen con CSS (transitions,
  keyframes), SVG y `requestAnimationFrame`. Si algo exige de verdad una librería
  (por ejemplo arrastrar y soltar complejo), propónla en el plan y espera el visto bueno.

## Dónde va cada cosa

- Piezas genéricas: `src/components/ui/<Nombre>.tsx`, exportadas en `src/components/ui/index.ts`.
- Piezas del chat: `src/components/chat/`.
- Bloques que genera el modelo: `src/components/generative/` (ver skill `generative-ui`).
- Utilidades de animación compartidas: `src/utils/motion.ts` (créalo si no existe).
- Estilos globales y keyframes: `src/index.css`, junto a los existentes.

## Diseño

- Colores **solo con tokens**: `bg`, `surface`, `surface-elevated`, `border`, `text`,
  `text-muted`, `accent`, `on-accent`, `danger`, `success`, `warning`. Nunca hex sueltos
  salvo en ilustraciones (y entonces con variante oscura).
- Espaciado, radios, sombras y tamaños de texto con las clases del `tailwind.config.js`
  (`rounded-lg`, `shadow-md`, `text-sm`…), que leen variables CSS.
- Estética: superficies claras, bordes finos, sombras suaves, mucho aire, iconos de trazo
  1.5 px. Tiene que verse bien en claro y en oscuro (`darkMode: 'class'`).

## Movimiento

- Usa las variables existentes: `--motion-fast` (120 ms), `--motion-base` (200 ms),
  `--motion-ease`. Para efectos más largos (morph, entrada de tarjetas) 300–450 ms con
  la misma curva o un muelle aproximado `cubic-bezier(0.34, 1.56, 0.64, 1)`.
- Anima solo `transform`, `opacity`, `clip-path`, `stroke-dashoffset` y atributos SVG.
  Nada de animar `width`/`height`/`top` en bucle.
- **Respeta `prefers-reduced-motion`**: ya hay bloques `@media (prefers-reduced-motion: reduce)`
  en `src/index.css` y un helper en `RavenMascot.tsx`. Muévelo a `src/utils/motion.ts`
  como `prefersReducedMotion()` + hook `useReducedMotion()` y úsalo: con movimiento
  reducido el cambio es instantáneo o un fundido corto.

## Accesibilidad

- Botones reales (`<button type="button">`), `aria-label` en los que solo tienen icono,
  `aria-pressed`/`aria-expanded` cuando haya estado.
- Foco visible (`focus-visible:ring-2 ring-accent/50`), navegación por teclado completa.
- Regiones que cambian solas (toasts, texto en streaming, estados de tareas) con
  `aria-live="polite"`.

## Textos

La interfaz de Kairos está en **español**, con frases cortas y claras. Los textos de los
ejemplos del catálogo (en inglés) no se copian; se escriben los propios.

## Cómo trabajar cada skill

1. Lee la skill y los archivos de Kairos que menciona.
2. Haz un plan breve: componentes, props, dónde se integra.
3. Implementa el componente aislado y luego intégralo en la app.
4. Comprueba `npm run build:check` y, si puedes, mira el resultado en el navegador
   (`npm run dev`) en claro, oscuro y con movimiento reducido.
5. Apunta lo hecho en `PLAN.md` en la versión que toque.
