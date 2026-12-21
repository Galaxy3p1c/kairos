---
name: toast-stack
description: >-
  Rehace los avisos (toasts) de Kairos como una pila animada: tipos éxito/error/aviso/info,
  estado de carga con progreso, toast.promise, acciones, descripción y posición
  configurable. Úsala para cambiar src/components/ui/Toast.tsx o cuando haya que notificar
  operaciones largas (guardar, instalar, actualizar, ejecutar herramientas).
---

# Pila de avisos (Toast)

> **Ya hecho en Kairos (0.1.13):** pila con hover que despliega y pausa, deslizar para
> descartar, tipo `loading`, `update(id, …)` y `toastPromise()` en `src/components/ui/Toast.tsx`.
> Pendiente: barra de progreso, posición configurable y usar `toastPromise` en Skills/MCP.

Lee antes `kairos-ui-base`.

## Qué se vio en el vídeo

- Un aviso compacto con spinner: «Creating event · Sunday at 9:00» que pasa a hecho.
- Botones para lanzar Success, Error, Warning e Info.
- Selector de **posición** (Top center, etc.).
- Props: `message` (obligatorio), `description`, `state`, `action { label, run }`,
  y en `toast.promise()`: `loading`, `success`, `error` (mensajes obligatorios).
- «Stacked notifications with progress and actions»: varios avisos se **apilan** uno
  detrás de otro (los de atrás más pequeños y algo transparentes) y se despliegan al
  pasar el ratón.

## Lo que hay ahora en Kairos

`src/components/ui/Toast.tsx`: store de zustand (`useToastStore`) con `add/remove`,
`ToastContainer` abajo a la derecha, tipos `success|error|warning|info`, `action
{ label, onClick }` y `duration`. Hay usos repartidos por la app (`useToast`): **no rompas
esa API**; amplíala.

## API nueva

```ts
toast('Guardado')                                   // info
toast.success('Skill instalada', { description: 'kairos-ui-base' })
toast.error('No se pudo conectar', { action: { label: 'Reintentar', run: retry } })
const id = toast.loading('Instalando actualización…')
toast.update(id, { state: 'success', message: 'Actualizado' })
toast.promise(installSkill(path), {
  loading: 'Instalando skill…',
  success: (s) => `Instalada «${s.name}»`,
  error: (e) => String(e),
})
```

- `state`: `'loading' | 'success' | 'error' | 'warning' | 'info'`.
- `progress?: number` (0–1) para barras de progreso (descargas, actualizaciones).
- `duration` por defecto 4 s; `loading` no caduca hasta que cambia de estado.
- Mantén `useToast()` como envoltorio compatible.
- Posición global en ajustes (`top-center`, `top-right`, `bottom-right`, `bottom-center`),
  por defecto `bottom-right` como ahora.

## Comportamiento de la pila

- Máximo 3 visibles; el resto esperan.
- Apilados: el de delante normal, los de detrás `translateY(-8px·i) scale(1 - 0.05·i)` y
  menos opacidad. Al pasar el ratón o enfocar, se separan en lista (transición 250 ms).
- Pausar el temporizador mientras el ratón está encima o la ventana no tiene foco.
- Entrada deslizando desde el borde + fundido; salida al revés. Deslizar hacia el lado
  para descartar (pointer events, umbral ~80 px).
- El icono pasa de spinner a check/x con `morphing-icons` si ya existe.
- Contenedor con `aria-live="polite"` (`assertive` para errores).

## Dónde usarlo

- `UpdateBanner.tsx`: progreso de descarga de la actualización.
- Instalar/eliminar skills (`src/pages/Skills.tsx`) y conectores MCP: `toast.promise`.
- `ToolCalls.tsx`: deshacer cambios de archivo con acción «Deshacer».

## Comprobar

- Lanzar 5 avisos seguidos: se apilan, se despliegan al pasar el ratón, caducan en orden.
- `toast.promise` con una promesa que falla muestra el error.
- Los usos antiguos de `useToast` siguen funcionando; `npm run build:check` pasa.
