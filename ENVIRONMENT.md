# Variables de entorno — Wattpad CLI

La aplicación carga variables del proceso y la configuración local del usuario desde `~/.wattpad/config/.env.production` (en Windows, `%USERPROFILE%\.wattpad\config\.env.production`). Usa `.env.production.example` como plantilla pública. El archivo `.env.production` local no se rastrea en Git ni se incluye en el ZIP de distribución. Los valores definidos en el proceso tienen prioridad.

| Variable | Valor por defecto | Uso |
| --- | --- | --- |
| `NODE_ENV` | `production` | Entorno (`production`, `development` o `test`). |
| `APP_ENV` | `production` | Entorno de la aplicación (`production`, `development` o `staging`). |
| `LOG_LEVEL` | `info` | Nivel de registro (`silent`, `error`, `warn`, `info`, `debug`). |
| `WATTPAD_BASE_URL` | `https://www.wattpad.com` | Sitio oficial de Wattpad. |
| `WATTPAD_API_BASE_URL` | `https://www.wattpad.com/api/v3` | API REST v3 usada por la aplicación (también acepta `WATTPAD_API_BASE`). |
| `WATTPAD_AUTH_URL` | `https://www.wattpad.com/login` | URL de autenticación en navegador. |
| `WATTPAD_TIMEOUT_MS` | `10000` | Timeout de las solicitudes HTTP en ms. |
| `WATTPAD_AUTH_TIMEOUT_MS` | `300000` | Tiempo máximo de espera para completar el inicio de sesión en navegador. |
| `WATTPAD_USER_AGENT` | User agent Chrome | Cabecera HTTP enviada a Wattpad. |
| `WATTPAD_VAULT_SALT` | compatibilidad heredada | Sal opcional suministrada externamente para descifrar sesiones antiguas; las nuevas usan una clave aleatoria local protegida. |
| `WATTPAD_BROWSER_EXECUTABLE_PATH` | Detección automática | Ruta a Chrome, Edge o Brave ya instalado para autenticación. |
| `WATTPAD_BROWSER_HEADLESS` | `false` | Ejecuta la automatización del navegador sin ventana. |
| `WATTPAD_DATA_DIR` | `~/.wattpad` | Ruta local alternativa para los datos del usuario. |
| `WATTPAD_AUTOSAVE_INTERVAL` | `20` | Segundos de inactividad antes de guardar cambios del editor. |
| `GITHUB_API_BASE_URL` | `https://api.github.com` | API de GitHub para comprobar Releases. |
| `GITHUB_REPOSITORY` | `MiguelCarlosRojas/Wattpad-CLI` | Repositorio oficial de Releases. |
| `RENDER_BASE_URL` | `https://wattpad-cli.onrender.com` | URL base del servidor de distribución. |
| `UPDATE_CHECK_ENABLED` | `true` | Habilita o deshabilita la comprobación de Releases. |
| `UPDATE_CHANNEL` | `stable` | Canal de actualizaciones (`stable` o `beta`). |
| `UPDATE_CHECK_INTERVAL_HOURS` | `12` | Intervalo mínimo entre comprobaciones automáticas de Releases. |

La configuración se carga explícitamente por la aplicación en `src/shared/config/env.config.ts`; no requiere `dotenv` ni `zod`. Nunca distribuyas credenciales, cookies ni sales compartidas en este archivo.

> **Nota sobre modalidades de compilación:** `BUILD_FLAVOR` y `__WATTPAD_BUILD_FLAVOR__` se ignoran explícitamente al leer archivos `.env`. La compilación pública se genera fijada a `release` mediante `bun run build:release`. Consulta `DEVELOPMENT.md` para flujos de trabajo internos.

## Servidor de distribución en Render

El servicio de Render solo sirve metadatos, instaladores y redirecciones a los activos de GitHub Releases:

- Build: `bun install --frozen-lockfile && bun x tsc --noEmit`
- Start: `bun run start:server`
- Health check: `/health`
- Host: `0.0.0.0`
- Puerto: variable `PORT` de Render

No guarda sesiones, manuscritos ni datos de cuentas y no consulta Wattpad.
