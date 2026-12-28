# Desarrollo interno — Wattpad CLI

Documentación técnica para quienes mantienen el proyecto localmente. Esta información no forma parte de la interfaz pública ni del `README.md` dirigido a usuarios.

## Modalidades de ejecución y compilación

La resolución centralizada vive en `src/shared/config/build-flavor.ts`:

- **`release` (predeterminada)**: distribución pública. No registra el panel de monitorización, no expone comandos `dev` ni `metrics`, no inicializa `MetricsService` y no crea la carpeta `~/.wattpad/dev/`.
- **`developer`**: entorno privado local con observabilidad completa y almacenamiento aislado en `~/.wattpad/dev/metrics/`.

`src/shared/config/env.config.ts` ignora explícitamente `BUILD_FLAVOR` y `__WATTPAD_BUILD_FLAVOR__` dentro de archivos `.env`, por lo que `.env.production` no puede activar el modo desarrollador.

## Ejecutar en modo desarrollador

```sh
bun run dev                  # TUI completa en modalidad developer
bun run dev:metrics          # Resumen de métricas de desarrollo
```

Subcomandos disponibles bajo `wattpad dev metrics` (también via `bun run dev:metrics <subcomando>`):

- `overview` — resumen general (estado, latencias API, imágenes, memoria, CPU).
- `api` — estadísticas por operación con promedio, mediana, P50/P95/P99, errores y 429.
- `images` — descargas, aciertos de caché, tiempos de decodificación/conversión/render y protocolos.
- `performance` — tiempos de renderizado, navegación, búsqueda, lectura, scroll y redimensionamiento.
- `errors` — registro agrupado y sanitizado de errores.
- `export [--csv]` — exporta diagnóstico sanitizado en `~/.wattpad/dev/metrics/exports/`.
- `doctor` — estado, retención y rutas del almacenamiento de desarrollo.
- `reset --yes` — elimina únicamente métricas, errores y sesiones de desarrollo.

## Almacenamiento privado

En modalidad `developer`, los datos se guardan aislados de los datos del usuario:

```text
~/.wattpad/dev/metrics/
├── metrics.json
├── errors.json
├── sessions/
└── exports/
```

La telemetría remota está desactivada por defecto y no se registran tokens, cookies, contraseñas ni contenido privado.

## Compilar la distribución pública (`release`)

```sh
bun run build:release
```

Ejecuta `src/app/bootstrap/build-release.ts` mediante `Bun.build` con:

- `__WATTPAD_BUILD_FLAVOR__ = "release"` fijado en tiempo de compilación.
- Salida minificada en `dist/wattpad-cli.js`.
- `playwright-core` como dependencia externa.

Los instaladores públicos (`src/distribution-assets/install.ps1` y `install.sh`) fijan además `BUILD_FLAVOR=release` en los lanzadores instalados.

## Verificaciones locales

```sh
bun install --frozen-lockfile
bun x tsc --noEmit
bun test
bun run build:release
git diff --check
```
