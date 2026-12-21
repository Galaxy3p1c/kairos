<p align="center">
  <img src="src/assets/brand/kairos-app-icon.svg" width="96" alt="Kairos">
</p>

<h1 align="center">Kairos</h1>

<p align="center">
  Tu chat de IA de escritorio: varios proveedores, herramientas, conectores MCP, skills y modo código.<br>
  Todo en tu equipo: tus conversaciones y claves no pasan por ningún servidor intermedio.
</p>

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

1. Abre Kairos y elige un proveedor: **Anthropic**, **Google**, **OpenRouter**, **OpenAI**, **Ollama** (local) o uno **personalizado** compatible con OpenAI.
2. Pega tu API key. Se guarda en `secrets.json`, dentro de la carpeta de datos de Kairos, con permisos para que solo tu usuario pueda leerlo (no se pide la contraseña del sistema cada vez). Las claves de versiones anteriores, que estaban en el llavero del sistema, se mueven ahí solas.
3. Escribe. En **Configuración → Perfil** puedes poner tu nombre, foto y lo que Kairos debe saber de ti.

## Qué hace

### Chat

- **Chat con streaming** con Claude, Gemini, GPT, cualquier modelo de OpenRouter o modelos locales con Ollama.
- **PDF en el chat**: adjunta un PDF y verás su nombre y número de páginas. Claude, Gemini, OpenAI y OpenRouter lo leen tal cual; con el resto, Kairos extrae el texto.
- **Pensamiento extendido**: botón **Pensar** junto al selector de modelo (o `/think`) para que el modelo razone antes de responder. El razonamiento se ve plegado («Pensó 12 s») encima de la respuesta. Solo aparece en los modelos que lo admiten.
- **Proyectos**: agrupa conversaciones con instrucciones y archivos de conocimiento comunes (texto, código, PDF e imágenes) que se añaden a todas ellas. Se crean desde el menú lateral o con `/proyecto`, y cada conversación se puede mover a uno.
- **Estilo de respuesta**: conciso, explicativo o formal (`/estilo`).

### Kairos Code

- Abre una carpeta de proyecto y deja que la IA lea, busque, escriba y ejecute comandos en ella. Cada cambio se ve como diff y se puede deshacer.
- **Modo plan** (`/plan` o Mayús+Tab): Kairos revisa el proyecto y propone un plan sin cambiar nada; luego lo ejecutas con un clic.
- **Lista de tareas** con el progreso del trabajo en directo.
- **Pregunta en vez de inventar**: si le falta información, Kairos te lo pregunta con opciones o respuesta libre.
- **`KAIROS.md`**: instrucciones del proyecto que Kairos sigue en cada sesión (también lee `CLAUDE.md` y `AGENTS.md`). Un proyecto del chat puede importarlas.
- **Modo ahorro** (`/ahorro`): gasta los mínimos tokens posibles.

### Además

- **Herramientas**: búsqueda web, leer páginas, archivos locales y terminal, con permisos a tu elección (preguntar siempre, solo las peligrosas o nunca).
- **Conectores (MCP)**: catálogo listo para instalar (GitHub, Notion, Playwright, memoria…) o añade cualquier servidor MCP por stdio o HTTP.
- **Skills**: instala carpetas con un `SKILL.md`; la IA las usa cuando encajan o las llamas con `/nombre`.
- **Uso y límites**: barra con lo que te queda del límite mensual y por minuto, y saldo de OpenRouter.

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
