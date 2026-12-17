# Plan de Kairos

## 0.1.6 (parche solo para Windows)

- [x] **Windows: que no se abra una terminal al abrir Kairos.**
  Al iniciar la app en Windows aparece también una ventana de consola negra.
  - Causa: a `src-tauri/src/main.rs` le falta la marca de app con ventana, así que
    Windows la trata como un programa de consola.
  - Arreglo: añadir al principio de `src-tauri/src/main.rs`:
    ```rust
    #![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
    ```
    (solo en las compilaciones de release; en desarrollo se mantiene la consola para ver los logs).
  - Revisar también que los comandos que lanza Kairos (herramienta de ejecutar comandos,
    servidores MCP por stdio) no abran ventanas de consola sueltas: en Windows hay que
    crearlos con `CREATE_NO_WINDOW` (`std::os::windows::process::CommandExt::creation_flags(0x0800_0000)`).
  - Comprobar: instalar el `setup.exe` en Windows, abrir Kairos y ver que solo aparece su ventana;
    usar una herramienta de comandos y un conector MCP y ver que tampoco salen consolas.

## 0.1.7

- [x] API key en todos los proveedores (opcional en Personalizado y Ollama) y edición
  de nombre, API key y Base URL de los proveedores ya creados.
- [x] Apple Silicon se compila en un Mac Intel de GitHub (las máquinas Apple Silicon
  cancelaban el trabajo por falta de capacidad).

## 0.1.8

- [x] Barrita de contexto de 3 colores (conversación, instrucciones y herramientas, libre)
  junto a la barra de prompts, con panel al pulsarla.
- [x] Los chats anteriores cargan aunque otra conversación esté respondiendo
  (antes se quedaban vacíos, sobre todo en Kairos Code); aviso de carga y Reintentar.
- [x] Parar y Esc detienen la conversación que responde, no la abierta.
