#!/usr/bin/env bash
# Wattpad CLI v__VERSION__ installer (Linux/macOS)
set -euo pipefail
minimum='1.2.0'
version='__VERSION__'
archive="wattpad-cli-v${version}.zip"
release="https://github.com/MiguelCarlosRojas/Wattpad-CLI/releases/download/v${version}"

version_ge() {
  local IFS=.
  local -a current required
  read -r -a current <<< "$1"
  read -r -a required <<< "$2"
  for i in 0 1 2; do
    local a="${current[$i]:-0}" b="${required[$i]:-0}"
    ((10#$a > 10#$b)) && return 0
    ((10#$a < 10#$b)) && return 1
  done
  return 0
}

if ! command -v bun >/dev/null 2>&1 || ! version_ge "$(bun --version 2>/dev/null || echo 0.0.0)" "$minimum"; then
  echo "Wattpad CLI requiere Bun $minimum o posterior."
  read -r -p '¿Quieres ejecutar ahora el instalador oficial de Bun? (s/N) ' consent
  [[ "$consent" =~ ^([sS]|[sS][iI]|[yY]|[yY][eE][sS])$ ]] || { echo 'Instalación cancelada.'; exit 1; }
  curl -fsSL https://bun.sh/install | bash
  export PATH="$HOME/.bun/bin:$PATH"
  version_ge "$(bun --version)" "$minimum" || { echo 'Bun no quedó instalado en una versión compatible.'; exit 1; }
fi

root="$HOME/.wattpad"
app="$root/app"
stage="$root/app-staging-$$"
backup="$root/app-backup-$$"
zipfile="$(mktemp "${TMPDIR:-/tmp}/wattpad-cli-XXXXXX.zip")"
trap 'rm -f "$zipfile"; rm -rf "$stage"' EXIT
mkdir -p "$root" "$HOME/.local/bin" "$root/auth" "$root/config" "$root/accounts" "$root/manuscripts" "$root/cache" "$root/logs"
curl -fsSL "$release/$archive" -o "$zipfile"
checksums="$(curl -fsSL "$release/SHA256SUMS.txt")"
expected="$(printf '%s\n' "$checksums" | awk -v file="$archive" '$2 == file || $2 == "*"file {print $1}')"
actual="$(sha256sum "$zipfile" 2>/dev/null | cut -d' ' -f1 || shasum -a 256 "$zipfile" | cut -d' ' -f1)"
[[ -n "$expected" && "$actual" == "$expected" ]] || { echo 'La verificación SHA-256 falló.'; exit 1; }
mkdir -p "$stage"
unzip -q "$zipfile" -d "$stage"
(cd "$stage" && bun install --production --frozen-lockfile)
if [[ -d "$app" ]]; then mv "$app" "$backup"; fi
mv "$stage" "$app"
cat > "$HOME/.local/bin/wattpad" <<'LAUNCHER'
#!/usr/bin/env bash
exec bun run "$HOME/.wattpad/app/src/index.ts" "$@"
LAUNCHER
chmod +x "$HOME/.local/bin/wattpad"
"$HOME/.local/bin/wattpad" --version
rm -rf "$backup"
echo "Wattpad CLI v${version} instalado. Asegura que ~/.local/bin esté en PATH."
