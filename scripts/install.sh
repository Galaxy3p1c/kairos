#!/usr/bin/env bash
# Instala la última versión de Kairos en macOS o Linux.
#   curl -fsSL https://raw.githubusercontent.com/Galaxy3p1c/kairos/main/scripts/install.sh | bash
set -euo pipefail

REPO="Galaxy3p1c/kairos"
API="https://api.github.com/repos/$REPO/releases/latest"

say() { printf '\033[1;36m›\033[0m %s\n' "$1"; }
fail() { printf '\033[1;31m✗\033[0m %s\n' "$1" >&2; exit 1; }

command -v curl >/dev/null || fail "Necesitas curl"
say "Buscando la última versión de Kairos…"
RELEASE="$(curl -fsSL "$API")" || fail "No se pudo consultar GitHub"
asset_url() { printf '%s' "$RELEASE" | grep -o '"browser_download_url": *"[^"]*"' | sed 's/.*"\(http[^"]*\)"/\1/' | grep -E "$1" | head -1; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

case "$(uname -s)" in
  Darwin)
    if [ "$(uname -m)" = "arm64" ]; then PATTERN='aarch64\.dmg$'; else PATTERN='x64\.dmg$'; fi
    URL="$(asset_url "$PATTERN")"
    [ -n "$URL" ] || fail "No hay instalador para este Mac en la última versión"
    say "Descargando $(basename "$URL")…"
    curl -fL --progress-bar "$URL" -o "$TMP/Kairos.dmg"
    say "Instalando en /Applications…"
    MOUNT="$(hdiutil attach -nobrowse -readonly "$TMP/Kairos.dmg" | tail -1 | sed 's/.*\(\/Volumes\/.*\)/\1/')"
    rm -rf /Applications/Kairos.app
    cp -R "$MOUNT/Kairos.app" /Applications/
    hdiutil detach "$MOUNT" -quiet || true
    # La app no está firmada por Apple: se quita la cuarentena para que abra sin avisos.
    xattr -cr /Applications/Kairos.app 2>/dev/null || true
    say "Listo. Abriendo Kairos…"
    open /Applications/Kairos.app
    ;;
  Linux)
    if command -v dpkg >/dev/null && [ "$(uname -m)" = "x86_64" ]; then
      URL="$(asset_url '_amd64\.deb$')"
      [ -n "$URL" ] || fail "No hay paquete .deb en la última versión"
      say "Descargando $(basename "$URL")…"
      curl -fL --progress-bar "$URL" -o "$TMP/kairos.deb"
      say "Instalando (te pedirá tu contraseña)…"
      sudo apt-get install -y "$TMP/kairos.deb"
      say "Listo. Busca «Kairos» en tus aplicaciones."
    else
      URL="$(asset_url '\.AppImage$')"
      [ -n "$URL" ] || fail "No hay AppImage en la última versión"
      mkdir -p "$HOME/.local/bin"
      say "Descargando $(basename "$URL")…"
      curl -fL --progress-bar "$URL" -o "$HOME/.local/bin/kairos"
      chmod +x "$HOME/.local/bin/kairos"
      say "Listo. Ejecuta: ~/.local/bin/kairos"
    fi
    ;;
  *) fail "Sistema no compatible. En Windows usa install.ps1" ;;
esac
