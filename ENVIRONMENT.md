# Variables de entorno — Wattpad CLI v0.0.4

La aplicación carga variables del proceso y la configuración local del usuario desde `~/.wattpad/config/.env.production` (en Windows, `%USERPROFILE%\.wattpad\config\.env.production`). El archivo del repositorio se usa como valor de desarrollo y no se incluye en el ZIP de distribución. Los valores definidos en el proceso tienen prioridad.

| Variable | Valor por defecto | Uso |
| --- | --- | --- |
| `NODE_ENV` | `production` | Entorno (`production`, `development` o `test`). |
| `APP_ENV` | `production` | Entorno de la aplicación (`production`, `development` o `staging`). |
| `LOG_LEVEL` | `info` | Nivel de registro. |
| `WATTPAD_BASE_URL` | `https://www.wattpad.com` | Sitio de Wattpad. |
| `WATTPAD_API_BASE` | `https://www.wattpad.com/api/v3` | API usada por la aplicación. |
| `WATTPAD_TIMEOUT_MS` | `10000` | Timeout de las solicitudes. |
| `WATTPAD_USER_AGENT` | User agent Chrome | Cabecera HTTP. |
| `WATTPAD_VAULT_SALT` | compatibilidad heredada | Se usa solo para descifrar sesiones antiguas; las nuevas usan una clave aleatoria local protegida. |
| `WATTPAD_AUTH_TIMEOUT_MS` | `300000` | Tiempo máximo de espera para completar inicio de sesión en navegador. |
| `WATTPAD_BROWSER_EXECUTABLE_PATH` | Detección automática | Ruta a Chrome, Edge o Brave ya instalado para autenticación. |
| `WATTPAD_BROWSER_HEADLESS` | `false` | Ejecuta la automatización del navegador sin ventana. |
| `WATTPAD_DATA_DIR` | `~/.wattpad` | Ruta local alternativa para los datos. |
| `WATTPAD_AUTOSAVE_INTERVAL` | `20` | Segundos de inactividad antes de guardar cambios del editor. |

La configuración se carga explícitamente por la aplicación; no requiere `dotenv` ni `zod`. Nunca distribuyas credenciales o cookies en este archivo.

## Servidor de distribución en Render

El servicio de Render solo sirve metadatos, instaladores y redirecciones a los activos de GitHub Releases:

- Build: `bun install --frozen-lockfile && bun x tsc --noEmit`
- Start: `bun run start:server`
- Health check: `/health`
- Host: `0.0.0.0`
- Puerto: variable `PORT` de Render

No guarda sesiones, manuscritos ni datos de cuentas y no consulta Wattpad.
