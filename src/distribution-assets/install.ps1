# Wattpad CLI v__VERSION__ — Windows installer
# Usage: irm __RENDER_BASE_URL__/cli/install.ps1 | iex
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Este instalador requiere Windows 10 u 11.' }
$MinimumBun = [version]'1.2.0'
$Release = 'https://github.com/__GITHUB_REPOSITORY__/releases/download/v__VERSION__'
$Archive = 'wattpad-cli-v__VERSION__.zip'

function Get-BunVersion {
  try {
    $raw = (& bun --version 2>$null | Select-Object -First 1)
    if ($LASTEXITCODE -eq 0) { return [version]$raw.Trim() }
  } catch {}
  return $null
}

$BunVersion = Get-BunVersion
if (-not $BunVersion -or $BunVersion -lt $MinimumBun) {
  if ($BunVersion) { Write-Host "Bun $BunVersion está instalado, pero se requiere Bun $MinimumBun o posterior." }
  else { Write-Host "Bun no está instalado. Wattpad CLI necesita Bun $MinimumBun o posterior." }
  $Consent = Read-Host '¿Quieres ejecutar ahora el instalador oficial de Bun? (s/N)'
  if ($Consent -notmatch '^(s|si|sí|y|yes)$') { throw 'Instalación cancelada. Instala Bun y vuelve a ejecutar este comando.' }
  Invoke-Expression (Invoke-WebRequest -UseBasicParsing 'https://bun.sh/install.ps1').Content
  $env:PATH = "$env:USERPROFILE\.bun\bin;$env:PATH"
  $BunVersion = Get-BunVersion
  if (-not $BunVersion -or $BunVersion -lt $MinimumBun) { throw 'Bun no quedó instalado en una versión compatible.' }
}

$Root = Join-Path $env:USERPROFILE '.wattpad'
$App = Join-Path $Root 'app'
$Bin = Join-Path $Root 'bin'
$Stage = Join-Path $Root ('app-staging-' + [guid]::NewGuid().ToString('N'))
$Backup = Join-Path $Root ('app-backup-' + [guid]::NewGuid().ToString('N'))
$Zip = Join-Path $env:TEMP $Archive
New-Item -ItemType Directory -Force -Path $Root, $Bin, (Join-Path $Root 'auth'), (Join-Path $Root 'config'), (Join-Path $Root 'accounts'), (Join-Path $Root 'manuscripts'), (Join-Path $Root 'cache'), (Join-Path $Root 'logs') | Out-Null
$ConfigFile = Join-Path $Root 'config\.env.production'
if (-not (Test-Path -LiteralPath $ConfigFile)) {
  $Config = @'
NODE_ENV=production
APP_ENV=production
LOG_LEVEL=info
WATTPAD_BASE_URL=https://www.wattpad.com
WATTPAD_API_BASE_URL=https://www.wattpad.com/api/v3
WATTPAD_AUTH_URL=https://www.wattpad.com/login
WATTPAD_AUTH_TIMEOUT_MS=300000
GITHUB_API_BASE_URL=https://api.github.com
GITHUB_REPOSITORY=__GITHUB_REPOSITORY__
RENDER_BASE_URL=__RENDER_BASE_URL__
UPDATE_CHECK_ENABLED=true
UPDATE_CHANNEL=stable
UPDATE_CHECK_INTERVAL_HOURS=12
'@
  [IO.File]::WriteAllText($ConfigFile, $Config + "`r`n", [Text.UTF8Encoding]::new($false))
}
try {
  Invoke-WebRequest -UseBasicParsing "$Release/$Archive" -OutFile $Zip
  $ChecksumFile = Join-Path $env:TEMP ($Archive + '.sha256')
  Invoke-WebRequest -UseBasicParsing "$Release/SHA256SUMS.txt" -OutFile $ChecksumFile
  $Checksums = [IO.File]::ReadAllText($ChecksumFile)
  $EscapedArchive = [regex]::Escape($Archive)
  $Match = [regex]::Match($Checksums, "(?m)^([a-fA-F0-9]{64})\s+\*?$EscapedArchive[ \t\r]*$")
  if (-not $Match.Success) { throw 'No se encontró el SHA-256 del paquete en SHA256SUMS.txt.' }
  $Expected = $Match.Groups[1].Value.ToLowerInvariant()
  $Actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $Zip).Hash.ToLowerInvariant()
  if ($Actual -ne $Expected) { throw 'La verificación SHA-256 del paquete falló.' }

  New-Item -ItemType Directory -Force -Path $Stage | Out-Null
  Expand-Archive -LiteralPath $Zip -DestinationPath $Stage -Force
  Push-Location $Stage
  try {
    & bun install --production --frozen-lockfile
    if ($LASTEXITCODE -ne 0) { throw 'Falló la instalación de dependencias de producción.' }
  } finally { Pop-Location }

  if (Test-Path -LiteralPath $App) { Move-Item -LiteralPath $App -Destination $Backup }
  Move-Item -LiteralPath $Stage -Destination $App
  $Launcher = Join-Path $Bin 'wattpad.cmd'
  $LauncherContent = "@echo off`r`nsetlocal`r`nset `"BUILD_FLAVOR=release`"`r`nbun --no-env-file run `"%USERPROFILE%\.wattpad\app\src\index.ts`" %*`r`n"
  [IO.File]::WriteAllText($Launcher, $LauncherContent, [Text.Encoding]::ASCII)

  $UserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $Entries = @($UserPath -split ';' | Where-Object { $_ })
  if (-not ($Entries | Where-Object { $_.TrimEnd('\') -ieq $Bin.TrimEnd('\') })) {
    [Environment]::SetEnvironmentVariable('Path', (($Entries + $Bin) -join ';'), 'User')
  }
  if (($env:PATH -split ';' | Where-Object { $_.TrimEnd('\') -ieq $Bin.TrimEnd('\') }).Count -eq 0) { $env:PATH = "$Bin;$env:PATH" }
  & $Launcher --version
  if ($LASTEXITCODE -ne 0) { throw 'La comprobación final de wattpad --version falló.' }
  $LegacyExe = Join-Path $Bin 'wattpad.exe'
  if (Test-Path -LiteralPath $LegacyExe) {
    $LegacyBackup = Join-Path $Bin 'wattpad-legacy-v1.exe'
    if (Test-Path -LiteralPath $LegacyBackup) { $LegacyBackup = Join-Path $Bin ('wattpad-legacy-' + [guid]::NewGuid().ToString('N') + '.exe') }
    Move-Item -LiteralPath $LegacyExe -Destination $LegacyBackup
    Write-Host "Se conservó el ejecutable anterior en $LegacyBackup para que wattpad.cmd resuelva la versión nueva."
  }
  if (Test-Path -LiteralPath $Backup) { Remove-Item -LiteralPath $Backup -Recurse -Force }
  Write-Host "Wattpad CLI v__VERSION__ instalado en $App"
  Write-Host 'Abre una nueva terminal y ejecuta: wattpad'
  Write-Host 'Para comprobar gráficos y protocolos: wattpad terminal doctor'
} catch {
  if (Test-Path -LiteralPath $Backup) {
    if (Test-Path -LiteralPath $App) { Remove-Item -LiteralPath $App -Recurse -Force }
    Move-Item -LiteralPath $Backup -Destination $App
  }
  throw
} finally {
  if (Test-Path -LiteralPath $Zip) { Remove-Item -LiteralPath $Zip -Force }
  if (Test-Path -LiteralPath $Stage) { Remove-Item -LiteralPath $Stage -Recurse -Force }
}
