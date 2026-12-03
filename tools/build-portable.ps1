param(
  [string]$Rcedit = ""
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'dist'
$out = Join-Path $dist 'Pulse-win32-x64'
$electronDist = Join-Path $root 'node_modules\electron\dist'
$zip = Join-Path $dist 'Pulse-win32-x64.zip'

if (-not (Test-Path (Join-Path $electronDist 'electron.exe'))) {
  throw 'Electron не найден. Сначала выполните: npm install'
}

Write-Host 'Очистка dist...'
Remove-Item $out -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item $zip -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $out | Out-Null

Write-Host 'Копирование Electron...'
Copy-Item (Join-Path $electronDist '*') $out -Recurse -Force
Remove-Item (Join-Path $out 'resources\default_app.asar') -Force -ErrorAction SilentlyContinue
Rename-Item (Join-Path $out 'electron.exe') 'Pulse.exe'

Write-Host 'Копирование приложения...'
$app = Join-Path $out 'resources\app'
New-Item -ItemType Directory -Force $app | Out-Null
Copy-Item -Path @(
  (Join-Path $root 'main.js'),
  (Join-Path $root 'preload.js'),
  (Join-Path $root 'package.json'),
  (Join-Path $root 'LICENSE'),
  (Join-Path $root 'README.md'),
  (Join-Path $root 'src'),
  (Join-Path $root 'assets')
) -Destination $app -Recurse -Force

New-Item -ItemType Directory -Force (Join-Path $app 'node_modules') | Out-Null
Copy-Item (Join-Path $root 'node_modules\systeminformation') (Join-Path $app 'node_modules\systeminformation') -Recurse -Force

if (-not $Rcedit) {
  foreach ($candidate in @(
    'C:\Temp\opencode\rcedit.exe',
    (Join-Path $env:LOCALAPPDATA 'Programs\rcedit\rcedit.exe')
  )) {
    if (Test-Path $candidate) { $Rcedit = $candidate; break }
  }
}

if ($Rcedit -and (Test-Path $Rcedit)) {
  Write-Host 'Установка иконки и версии...'
  & $Rcedit (Join-Path $out 'Pulse.exe') `
    --set-icon (Join-Path $root 'assets\icon.ico') `
    --set-file-version '1.0.0.0' `
    --set-product-version '1.0.0' `
    --set-version-string 'CompanyName' 'falselen' `
    --set-version-string 'ProductName' 'Pulse' `
    --set-version-string 'FileDescription' 'Pulse - system metrics overlay for Windows' `
    --set-version-string 'LegalCopyright' 'MIT License' `
    --set-version-string 'OriginalFilename' 'Pulse.exe' `
    --set-version-string 'InternalName' 'Pulse' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "rcedit завершился с кодом $LASTEXITCODE" }
} else {
  Write-Warning 'rcedit не найден — EXE останется со стандартной иконкой Electron.'
}

Write-Host 'Создание ZIP...'
Compress-Archive -Path $out -DestinationPath $zip -CompressionLevel Optimal

$size = (Get-Item $zip).Length / 1MB
Write-Host ('Готово: {0} ({1:N1} МБ)' -f $zip, $size)
