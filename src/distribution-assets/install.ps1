# Wattpad CLI v__VERSION__ — Windows installer
# Usage: irm https://wattpad-cli.onrender.com/cli/install.ps1 | iex
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Este instalador requiere Windows 10 u 11.' }
$MinimumBun = [version]'1.2.0'
$Release = 'https://github.com/MiguelCarlosRojas/Wattpad-CLI/releases/download/v__VERSION__'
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
try {
  Invoke-WebRequest -UseBasicParsing "$Release/$Archive" -OutFile $Zip
  $Checksums = (Invoke-WebRequest -UseBasicParsing "$Release/SHA256SUMS.txt").Content
  $EscapedArchive = [regex]::Escape($Archive)
  $Match = [regex]::Match($Checksums, "(?m)^([a-fA-F0-9]{64})\s+\*?$EscapedArchive$")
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
  $LauncherContent = "@echo off`r`nbun run `"%USERPROFILE%\.wattpad\app\src\index.ts`" %*`r`n"
  [IO.File]::WriteAllText($Launcher, $LauncherContent, [Text.Encoding]::ASCII)

  $UserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $Entries = @($UserPath -split ';' | Where-Object { $_ })
  if (-not ($Entries | Where-Object { $_.TrimEnd('\') -ieq $Bin.TrimEnd('\') })) {
    [Environment]::SetEnvironmentVariable('Path', (($Entries + $Bin) -join ';'), 'User')
  }
  if (($env:PATH -split ';' | Where-Object { $_.TrimEnd('\') -ieq $Bin.TrimEnd('\') }).Count -eq 0) { $env:PATH = "$Bin;$env:PATH" }
  & $Launcher --version
  if ($LASTEXITCODE -ne 0) { throw 'La comprobación final de wattpad --version falló.' }
  if (Test-Path -LiteralPath $Backup) { Remove-Item -LiteralPath $Backup -Recurse -Force }
  Write-Host "Wattpad CLI v__VERSION__ instalado en $App"
  Write-Host 'Abre una nueva terminal y ejecuta: wattpad'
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
