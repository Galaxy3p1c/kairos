# Instala la última versión de Kairos en Windows.
#   irm https://raw.githubusercontent.com/Galaxy3p1c/kairos/main/scripts/install.ps1 | iex
$ErrorActionPreference = 'Stop'
$repo = 'Galaxy3p1c/kairos'
Write-Host '› Buscando la última versión de Kairos…' -ForegroundColor Cyan
$release = Invoke-RestMethod "https://api.github.com/repos/$repo/releases/latest"
$asset = $release.assets | Where-Object { $_.name -match '_x64-setup\.exe$' } | Select-Object -First 1
if (-not $asset) { throw 'No hay instalador de Windows en la última versión' }
$file = Join-Path $env:TEMP $asset.name
Write-Host "› Descargando $($asset.name)…" -ForegroundColor Cyan
Invoke-WebRequest $asset.browser_download_url -OutFile $file
Write-Host '› Instalando…' -ForegroundColor Cyan
Start-Process $file -ArgumentList '/S' -Wait
Remove-Item $file -ErrorAction SilentlyContinue
Write-Host '✓ Listo. Busca «Kairos» en el menú Inicio.' -ForegroundColor Green
