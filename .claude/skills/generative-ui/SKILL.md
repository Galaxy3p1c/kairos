---
name: generative-ui
description: >-
  Permite que el modelo responda en Kairos con tarjetas interactivas en vez de solo texto
  (interfaz generativa): tiempo por horas, conversión/traducción, tarjetas de productos en
  carrusel, mapa con lugares, imagen que se forma mientras se genera, gráficos, tablas,
  tabla agrupada, tablero kanban y mapa por regiones. Úsala al añadir bloques que el
  modelo puede generar o al tocar MarkdownRenderer y ArtifactViewer.
---

# Interfaz generativa

Lee antes `kairos-ui-base`. Archivos clave: `src/components/chat/MarkdownRenderer.tsx`
(los bloques de código pasan por `CodeBlock` según `language-…`), `ArtifactViewer.tsx`.

## Mecanismo común (hazlo primero)

El modelo escribe un bloque de código con un lenguaje reservado y JSON dentro:

````
```kairos:weather
{ "place": "Madrid", "now": 14, "unit": "C", "summary": "Parcialmente nublado",
  "hours": [{ "t": "08:00", "v": 9 }, …] }
```
````

- `src/components/generative/registry.ts`: mapa `tipo → { component, schema }`.
- En `MarkdownRenderer`, si `lang` empieza por `kairos:` se busca en el registro; el JSON
  se valida (validador propio, pequeño) y se pinta el componente. Si es inválido o está a
  medio llegar (streaming), se muestra un **esqueleto** con brillo, no un error.
- Instrucción de sistema (en `src/utils/sendMessage.ts`), activable en Ajustes →
  Herramientas: lista breve de tipos disponibles y su JSON, generada desde el registro.
- Cada tarjeta tiene menú «Copiar datos» y «Ver como tabla».

## Tarjetas (lo que se vio y qué hacer)

| Tipo | En el vídeo | En Kairos |
|---|---|---|
| `kairos:weather` | «67°F San Francisco, Partly sunny» con curva amarilla por horas | Temperatura grande, icono, lugar y curva SVG suave por horas; pestaña «Semana». |
| `kairos:conversion` | «English: Thank you ⇅ Japanese: ありがとう» | Dos filas (origen/destino) con banderas o unidades y botón ⇅ que intercambia con animación. Sirve para idiomas, unidades y monedas. |
| `kairos:products` | Carrusel «Orb lamp $48, Prism $32, Cube stool $120» con flechas | Carrusel horizontal con scroll-snap, flechas, tarjetas con imagen, nombre, precio y enlace. |
| `kairos:map` | Mapa con calles, punto azul y ruta | SVG/canvas simple sin teselas externas: puntos con etiquetas sobre una cuadrícula y ruta opcional; botón «Abrir en mapas». (Sin servicios externos; Kairos no llama a terceros.) |
| `kairos:image` | «A canvas forming as it generates»: imagen difusa → nítida con puntos | Mientras una herramienta de imagen trabaja: lienzo con ruido/puntos (ver `ui-effects` semitono) que se enfoca al llegar la imagen. |
| `kairos:chart` | Barras grises con la última negra | Barras, líneas y área en SVG propio; destaca el último valor o el máximo; tooltip; colores con tokens. Lee la skill `dataviz` si está disponible. |
| `kairos:table` | Filas con estado (check, reloj) | Tabla con ordenar por columna y columna de estado con iconos. |
| `kairos:grouped-table` | «Issues grouped by status» | Grupos plegables con contador. |
| `kairos:kanban` | Columnas con tarjetas arrastrables | Columnas con tarjetas; arrastrar con pointer events propios (sin librería). |
| `kairos:region-map` | Mapa de EE. UU. sombreado por ingresos, con zoom | Opcional y al final: solo si se incluye un SVG de regiones con licencia libre; escala secuencial con tokens. |

Animación de entrada común: la tarjeta aparece con fundido + subida de 6 px y sus
elementos internos en cascada (40 ms entre ellos).

## Comprobar

- Pedir «¿qué tiempo hace en Madrid?» con un JSON de ejemplo: se pinta la tarjeta.
- JSON a medio llegar → esqueleto; JSON roto al final → bloque de código normal con aviso.
- `npm run build:check` pasa.
