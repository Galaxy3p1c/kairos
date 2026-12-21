<p align="center">
  <img src="src/assets/brand/kairos-app-icon.svg" width="96" alt="Kairos">
</p>

<h1 align="center">Kairos</h1>

<p align="center">
  Una app de escritorio para trabajar con IA —y programar con ella— usando <b>tus propios modelos</b>.<br>
  Sin terminal, sin archivos de configuración y sin servidor intermedio.
</p>

---

## ¿Qué es Kairos?

Kairos es una aplicación de escritorio (macOS, Windows y Linux) con dos modos:

- **Chat**: conversas con el modelo que elijas, le adjuntas PDF e imágenes, le pides que razone antes de responder y organizas tus conversaciones en proyectos.
- **Kairos Code**: abres la carpeta de un proyecto y la IA lee, busca, edita y ejecuta comandos en ella. Te enseña cada cambio, te pide permiso y te deja deshacerlo.

Kairos **no es un modelo ni un servicio de IA**: es la aplicación desde la que usas los modelos que ya tienes.

> **Estado: beta.** Funciona y se usa a diario, pero aún está en desarrollo y puede fallar. Si te pasa, [abre un issue](https://github.com/Galaxy3p1c/kairos/issues).

## ¿Por qué existe?

Los agentes de IA para programar —[OpenCode](https://opencode.ai) y otros *harness* parecidos— son muy potentes, pero suelen vivir en la terminal y piden configurar proveedores, permisos y herramientas a mano. Kairos nace como una alternativa pensada para que sea **fácil de usar**:

- Una **app normal**: la instalas, la abres y ya está. Todo se configura con pantallas, no con archivos.
- **Sin atarte a nadie**: eres tú quien pone el proveedor y el modelo, y los cambias cuando quieras, incluso a mitad de una conversación.
- **Control a la vista**: ves qué hace la IA paso a paso, apruebas lo que toca tu carpeta y deshaces cualquier cambio.
- **Un solo sitio** para el chat del día a día y para programar, con tus conversaciones, skills y conectores en el mismo lugar.

## Tú pones el modelo

Kairos no incluye modelos, créditos ni claves. **Tienes que añadir tu propio proveedor** la primera vez que lo abres:

| Proveedor | Qué necesitas |
|---|---|
| **Anthropic** (Claude) | Una API key de Anthropic |
| **OpenAI** (GPT) | Una API key de OpenAI |
| **Google** (Gemini) | Una API key de Google AI Studio |
| **OpenRouter** | Una API key de OpenRouter: da acceso a cientos de modelos con una sola cuenta |
| **Ollama** | Nada de pago: modelos locales que corren en tu propio equipo |
| **Personalizado** | La dirección y la clave de cualquier servidor compatible con la API de OpenAI |

- **Pagas directamente a tu proveedor**, según lo que uses. Kairos no cobra ni se queda con nada.
- Tu clave y tus conversaciones **se quedan en tu equipo**: Kairos habla directamente con el proveedor que elijas y no pasa nada por ningún servidor nuestro.
- Puedes tener **varios proveedores a la vez** y elegir el modelo en cada conversación.

## Qué puedes hacer

**En el chat**
- Respuestas en directo con cualquier modelo de tus proveedores.
- **PDF e imágenes**: Kairos los entiende; si el modelo no lee PDF, extrae el texto.
- **Pensamiento extendido** (`/think`): el modelo razona antes de responder y ves su razonamiento plegado.
- **Proyectos** (`/proyecto`): instrucciones y archivos de conocimiento comunes a un grupo de conversaciones.
- Estilo de respuesta (conciso, explicativo, formal), búsqueda en todos tus mensajes y exportación a Markdown o PDF.

**En Kairos Code**
- Lee, busca, edita archivos y ejecuta comandos **en la carpeta de proyecto que abres**.
- **Modo plan** (`/plan`): propone un plan sin cambiar nada y lo ejecutas con un clic.
- **Lista de tareas** con el progreso en directo.
- **Pregunta en lugar de inventar**: si le falta algo, te lo pregunta con opciones.
- **`KAIROS.md`**: reglas del proyecto que Kairos sigue en cada sesión (también lee `CLAUDE.md` y `AGENTS.md`).
- **Modo ahorro** (`/ahorro`) para gastar los mínimos tokens.

**Y además**
- **Conectores (MCP)**: catálogo listo (GitHub, Notion, Playwright, memoria…) o cualquier servidor MCP propio.
- **Skills**: carpetas con un `SKILL.md` que la IA usa cuando encajan o llamas con `/nombre`.
- **Uso y límites**: barra con lo que te queda de tu límite y del saldo de OpenRouter.
- **Permisos a tu medida**: preguntar siempre, solo en lo peligroso o nunca.

---

## Instalación

### Con un comando

**macOS y Linux** (abre la Terminal y pega):

```bash
curl -fsSL https://raw.githubusercontent.com/Galaxy3p1c/kairos/main/scripts/install.sh | bash
```

**Windows** (abre PowerShell y pega):

```powershell
irm https://raw.githubusercontent.com/Galaxy3p1c/kairos/main/scripts/install.ps1 | iex
```

### O descargando el instalador

Ve a **[Releases](https://github.com/Galaxy3p1c/kairos/releases/latest)** y descarga el de tu sistema:

| Sistema | Archivo |
|---|---|
| macOS con Apple Silicon (M1, M2, M3, M4) | `Kairos_x.y.z_aarch64.dmg` |
| macOS con Intel | `Kairos_x.y.z_x64.dmg` |
| Windows 10/11 | `Kairos_x.y.z_x64-setup.exe` |
| Linux (Ubuntu, Debian…) | `kairos_x.y.z_amd64.deb` |
| Linux (cualquiera) | `kairos_x.y.z_amd64.AppImage` |

> **macOS: «Kairos está dañada» o «no se puede abrir».** La app aún no está firmada por Apple.
> Arrástrala a Aplicaciones y ejecuta una vez en la Terminal:
> ```bash
> xattr -cr /Applications/Kairos.app
> ```
> El instalador de un comando ya lo hace por ti.

> **Windows: «Windows protegió su PC».** Pulsa *Más información* → *Ejecutar de todas formas*.

## Primeros pasos

1. Abre Kairos. La primera vez te pide **añadir un proveedor**: elige uno de la tabla de arriba.
2. Pega tu **API key** (o, con Ollama, la dirección de tu servidor local). Se guarda en `secrets.json`, dentro de la carpeta de datos de Kairos, con permisos para que solo tu usuario pueda leerlo. No se pide la contraseña del sistema cada vez. Las claves de versiones anteriores, que estaban en el llavero del sistema, se mueven ahí solas.
3. Elige un modelo y escribe. Para programar, entra en **Kairos Code** y abre la carpeta de tu proyecto.
4. En **Configuración → Perfil** puedes poner tu nombre, foto y lo que Kairos debe saber de ti.

## Desarrollo

Necesitas [Node.js 20+](https://nodejs.org), [Rust](https://rustup.rs) y los [requisitos de Tauri](https://tauri.app/start/prerequisites/) de tu sistema.

```bash
git clone https://github.com/Galaxy3p1c/kairos.git
cd kairos
npm install
npm run tauri:dev
```

| Comando | Qué hace |
|---|---|
| `npm run tauri:dev` | App en modo desarrollo con recarga en caliente |
| `npm run tauri:build` | Genera el instalador en `src-tauri/target/release/bundle` |
| `npx tsc --noEmit` | Comprueba los tipos del frontend |
| `cd src-tauri && cargo test --lib` | Pruebas del backend |

**Stack:** Tauri 2 · Rust (sqlx/SQLite, reqwest) · React 18 · Vite · Tailwind · Zustand · React Query.

### Publicar una versión

1. Sube la versión en `package.json`, `src-tauri/tauri.conf.json` y `src-tauri/Cargo.toml`.
2. Crea y sube la etiqueta:
   ```bash
   git tag vX.Y.Z && git push origin vX.Y.Z
   ```
   También puedes crearla desde la web (sirve desde el móvil): **Releases → Draft a new release**, escribe `vX.Y.Z` en *Choose a tag*, elige la rama y pulsa *Publish release*.
3. GitHub Actions compila los instaladores de macOS (Apple Silicon e Intel), Windows y Linux y los sube a esa release (unos 20 minutos).

## Licencia

[MIT](LICENSE)
