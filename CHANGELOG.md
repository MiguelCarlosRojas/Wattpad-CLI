# Registro de Cambios — Wattpad CLI

Todas las modificaciones notables de este proyecto se documentan en este archivo.

El formato se basa en [Keep a Changelog](https://keepachangelog.com/es-ES/1.0.0/) y este proyecto se adhiere a [Semantic Versioning](https://semver.org/lang/es/).

---

## [0.0.8] - 2026-12-28

### Añadido
- **Modalidades de compilación `release` y `developer`**: separación centralizada en `src/shared/config/build-flavor.ts` y compilación pública fijada en `release` mediante `bun run build:release` (`src/app/bootstrap/build-release.ts`).
- **Observabilidad privada para desarrolladores** (exclusiva de la modalidad `developer`, no visible ni inicializada en `release`): métricas de API (promedio, mediana, P50/P95/P99), imágenes, experiencia de usuario, terminal, errores agrupados y sanitizados, exportación JSON/CSV y acceso interno mediante `bun run dev` / `bun run dev:metrics`.
- **Búsqueda avanzada**: filtros combinables con etiqueta explícita de alcance entre filtros del servidor (idioma numérico verificado y contenido maduro) y filtros locales sobre la página actual (género, estado, orden, etiquetas, mínimos de lecturas/votos/capítulos y fecha de actualización), además de cancelación de solicitudes obsoletas con `AbortController`.
- **Actualizaciones automáticas configurables**: preferencia persistente `autoUpdates`, canal (`stable`/`beta`) e intervalo de comprobación en Configuración, respetados en segundo plano sin reiniciar la aplicación automáticamente.
- **Documentación separada**: añadido `DEVELOPMENT.md` para flujos internos de desarrollo manteniendo `README.md` centrado únicamente en funciones públicas.

### Mejorado
- **Viewport y scroll adaptativo**: cálculo centralizado en `src/platform/terminal/layout/viewport.ts` con `ScrollState` independiente por vista y panel, compatible con terminales pequeñas (`40×12` hasta `180×50`), teclado (`↑`/`↓`/`PageUp`/`PageDown`/`Home`/`End`) y rueda del mouse.
- **Pipeline de imágenes**: procesamiento con `Bun.Image` (`lanczos3` cuando está disponible, respaldo por promedio ponderado por alfa), geometría de celda (`resolveCellGeometry`), clave de caché por protocolo/caja/geometría/calidad, SIXEL con paleta de 240 colores y dithering opcional determinista, transmisión PNG sin pérdida para Kitty e iTerm2 y fallback Unicode claramente identificado.
- **Centro de actualizaciones**: `UpdatesView` rediseñada con versión instalada, última Release, estado `al día` o actualización disponible, notas reales, progreso de descarga, verificación HTTPS + SHA-256, staging, copia de seguridad, rollback e historial local.
- **Configuración general**: organización por categorías (`General`, `Terminal`, `Imágenes`, `Actualizaciones` y `Datos` en `release`), persistencia preservando claves desconocidas, confirmaciones para acciones destructivas y aplicación inmediata en tiempo de ejecución.
- **Diagnóstico de terminal**: `wattpad terminal doctor` y `terminal images` muestran geometría de celda, algoritmo de redimensionamiento, calidad, detalle de color por protocolo y limitaciones (incluido el estado no-TTY).

### Corregido
- **Altura de miniaturas en búsqueda**: corregida la doble resta de `body.length` en `SearchView` que podía recortar portadas en resultados inferiores.
- **Scroll y límites en terminales pequeñas**: las vistas respetan `height - 1` filas y `width` columnas en las dimensiones probadas (`40×12` a `180×50`). *(Nota: la validación visual real de rueda de mouse y nitidez en píxeles de SIXEL/Kitty/iTerm2 requiere un TTY físico interactivo y no ha podido comprobarse en este entorno sin terminal gráfica.)*
- **Comandos posicionales no registrados**: cualquier comando desconocido (incluidos `metrics` o `dev` en `release`) devuelve un error genérico sin revelar herramientas internas.
- **Visualización en `UpdatesView`**: corregida la presentación del estado al día y de las notas de la versión cuando no hay actualización disponible.

### Seguridad
- **Aislamiento de herramientas internas**: en `release` no se registran rutas, comandos, menú ni secciones de configuración de monitorización, y `MetricsService` no lee disco, no crea `~/.wattpad/dev/` ni inicia temporizadores.
- **Bloqueo de `BUILD_FLAVOR` en `.env`**: `src/shared/config/env.config.ts` ignora `BUILD_FLAVOR` y `__WATTPAD_BUILD_FLAVOR__` provenientes de archivos `.env`.
- **Almacenamiento privado aislado**: en `developer`, las métricas, errores, sesiones y exportaciones se guardan exclusivamente en `~/.wattpad/dev/metrics/`, separados de sesión, configuración y manuscritos, y con telemetría remota desactivada.
- **Exclusión absoluta de archivos `.env*`**: ningún archivo `.env*` se rastrea en Git ni se incluye en el paquete público de distribución.

### Pruebas
- **Cobertura ampliada (178 pruebas en 21 archivos)**: nuevas suites `build-flavor.test.ts` (aislamiento `release`/`developer`), `viewport.test.ts` (matriz `40×12` a `180×50`), `image-quality.test.ts` (geometría, PNG/JPEG/WebP, SIXEL/Kitty/iTerm2/Unicode y caché), `update-service.test.ts` (SemVer, SHA-256, historial y rollback), `settings.test.ts` (persistencia y separación de UI), `search-filters.test.ts` (filtros servidor/local y cancelación) y `metrics-service.test.ts` (latencias, agrupación, rotación y sanitización).

---

## [0.0.7] - 2026-12-21

### Corregido
- **Renderizado ANSI estable y sin duplicaciones**: `AnsiRenderer` ahora desdobla saltos de línea incrustados (`\n`/`\r`), posiciona explícitamente cada fila (`\x1b[row;1H`), cierra estilos antes de `\x1b[K` (`\x1b[0m\x1b[K`), utiliza salida sincronizada (`\x1b[?2026h`/`\x1b[?2026l`) y recorta colocaciones gráficas fuera del viewport útil.
- **Cálculo real de ancho de columnas**: `visibleLength`, `truncate`, `truncateAnsi` y `wrapText` contemplan secuencias OSC/APC/DCS, emojis, caracteres anchos CJK y pares sustitutos UTF-16.
- **Selección inequívoca**: nuevo `selectionStyle()` con fondo cálido de alto contraste en terminales TrueColor y modo inverso (`\x1b[7m`) en terminales básicas para menús, resultados, biblioteca, historias, capítulos y configuración.
- **Sin doble renderizado tras transiciones**: `AppShell` evita redibujar dos veces cuando `handleKey()` navega a otra vista, y las vistas cancelan callbacks de imagen al cerrarse (`onLeave`).
- **Imágenes HD reales e imágenes de capítulos**:
  - `isWattpadImageUrl()` admite ahora el proxy oficial de imágenes dentro de capítulos (`https://img.wattpad.com/{sha1}/{hex}`, sin extensión de archivo), manteniendo HTTPS y la validación estricta de dominios/redirecciones.
  - `getHighResCandidates()` e `ImageFetcher.fetchBest()` priorizan variantes HD reales comprobadas en Wattpad (portadas `256→512` hasta 512×800 y avatares `128→512/256` hasta 512×512), con deduplicación de descargas simultáneas y caché con dimensiones reales.
  - `ProfileView` muestra el avatar real en alta resolución, ajusta descripciones multilínea y soporta `backgroundUrl` en la vista previa (`V`).
  - `StoryReaderView` extrae de forma segura bloques ordenados de texto e imágenes (`parseChapterBlocks`), descarta etiquetas peligrosas/URLs externas, deduplica consecutivas y renderiza imágenes en su posición original respetando los límites del viewport.
- **Navegación real de partes en el lector**: corregido el fallo por el que pulsar `→` permanecía en la parte 1 (el endpoint `storytext` ignora `page`). Ahora `→`/`←` avanzan y retroceden usando los IDs reales de `details.parts`, con estado atómico (ID, título, índice, contenido y scroll), protección contra respuestas obsoletas y límites claros en la primera y última parte.

### Añadido
- **Scroll con la rueda del mouse (SGR Mouse Mode)**: `TerminalAdapter` activa `\x1b[?1000h\x1b[?1006h` en terminales interactivas (desactivable con `WATTPAD_MOUSE=0` o `TERM=dumb`) y lo restaura siempre al salir o ante señales/errores. `KeyboardListener` interpreta ráfagas coalescidas, secuencias divididas y eventos SGR sin convertirlos en texto.
- Soporte de rueda del mouse en el lector (scroll vertical de 3 líneas con límites), menú principal, búsqueda, detalles, perfil, biblioteca, mis historias, capítulos, actividad, configuración y paleta de comandos.
- Atajos `PageUp`, `PageDown`, `Home`, `End` y barra de progreso porcentual en el lector.
- 21 nuevas pruebas automatizadas para renderizado diferencial/ancho real, mouse SGR/ráfagas, URLs HD/proxy de capítulos y navegación de partes/scroll en el lector (104 pruebas en total).

---

## [0.0.6] - 2026-12-13

### Añadido
- Rediseño visual de la TUI: encabezado con logotipo, versión, usuario real, conexión y directorio de trabajo; navegación lateral agrupada en EXPLORAR, CREAR, ACTIVIDAD y CUENTA; panel principal, panel de vista previa y pie contextual.
- Diseños adaptables grande, mediano y pequeño, con reajuste en vivo, limpieza de imágenes, conservación de la selección y confirmación de operaciones destructivas.
- Redibujado diferencial por líneas para evitar parpadeo y reducir escrituras cuando solo cambia una parte de la pantalla.
- Comandos `wattpad terminal doctor`, `terminal images`, `terminal setup`, `terminal reset` con valores obtenidos de comprobaciones reales.
- Sonda gráfica activa (XTSMGRAPHICS y Kitty) y lectura de la versión AppX instalada de Windows Terminal; si no hay respuesta no se asume soporte.
- Configuración de terminal propia en `~/.wattpad/config/terminal.json` y perfil opcional y reversible de Windows Terminal mediante fragmento JSON.
- Estados de UTF-8, color de 24 bits, TTY, decodificador, códecs y caché en el diagnóstico.
- Portadas reales de Wattpad en los resultados de búsqueda, en los detalles de la historia y en una vista previa ampliada, además del avatar del autor cuando la API lo devuelve.
- Descarga asíncrona de imágenes con caché local en `~/.wattpad/cache/images`, tamaños CDN reducidos, límite de 5 MB, tiempo de espera de 10 segundos y validación por bytes mágicos.
- Detección automática de imágenes inline: Kitty Graphics Protocol, iTerm2/WezTerm, SIXEL (Windows Terminal 1.22+) y fallback Unicode de media altura con color verdadero.
- Apertura de la portada descargada con el visor predeterminado del sistema desde la vista previa (`O`).

### Documentación
- README con el nuevo diseño adaptable, atajos, comandos de terminal, protocolos compatibles, variable `WATTPAD_IMAGE_PROTOCOL` y comportamiento sin soporte gráfico.

---

## [0.0.5] - 2026-12-11

### Añadido
- Sección "Comentarios y actividad" con recuentos públicos reales por historia y capítulo, fechas y enlace al capítulo oficial. No intenta recuperar mensajes privados retirados por Wattpad.
- Sección "Notificaciones" como acceso honesto al sitio oficial; no consulta la ruta retirada que devolvía HTTP 404.
- Pantallas de Mi perfil, Configuración y Actualizaciones conectadas al menú principal.
- Paginación en Biblioteca y en Mis historias, con indicadores diferenciados de información actualizada, local, vacía, parcial, no disponible, no compatible y requiere abrir Wattpad.
- Consulta de capítulos publicados desde la administración de una historia, con recuentos de comentarios y fechas reales.
- Copia de seguridad completa del manuscrito local y restauración de versiones anteriores de capítulos.
- Diagnóstico ampliado con estados OK, PARTIAL, UNAVAILABLE, UNSUPPORTED y NOT_CHECKED.

### Corregido
- El menú principal abre todas las secciones y ya no presenta "Buzón" como si los mensajes privados siguieran disponibles.
- "Publicar" ya no afirma que los cambios se publicaron: abre el editor oficial de Wattpad.
- El editor usa el intervalo de autoguardado configurado y evita reescribir o respaldar capítulos sin cambios.
- Las métricas remotas de Mis historias ya no se sobrescriben con ceros del manuscrito local.
- Las categorías numéricas de Wattpad no se muestran como si fueran nombres de género.
- La exportación genera un nombre de archivo seguro incluso con títulos vacíos o solo símbolos.

### Limitaciones declaradas
- La lectura del texto de comentarios y de notificaciones no tiene integración autorizada en la CLI; se realiza en Wattpad.
- La publicación automática de capítulos no está implementada.
- La biblioteca vacía solo se informa tras una respuesta JSON válida de Wattpad; los errores no se muestran como listas vacías.

---

## [0.0.4] - 2026-12-11

### Corregido
- Detecta la identidad real desde el modelo autenticado de Wattpad y conserva un perfil parcial basado solo en campos reales cuando el endpoint publico no esta disponible.
- Evita depender de nombres de cookie o perfiles ficticios; las sesiones se guardan con cifrado autenticado y permisos restringidos.
- Corrige las rutas de biblioteca para usar el nombre de usuario aceptado por la API v3.
- Mantiene la sesion guardada si no se puede verificar por red o una respuesta inesperada.
- El buzón ya no presenta el snippet como si fuera el historial de mensajes.

## [0.0.3] — 2026-12-11

### Corregido
- Invalida la caché de actualizaciones cuando cambia la versión instalada o el canal, evitando volver a anunciar una Release ya instalada.

---

## [0.0.2] — 2026-12-11

### Corregido
- Eliminada la Release obsoleta v1.0.0 y su etiqueta, conservando intacta la Release v0.0.1.
- Configuración de producción centralizada y cargada desde el directorio del usuario, sin incluir archivos `.env` en el paquete.
- Añadida detección de Releases estables de GitHub, comparación SemVer, notificación no bloqueante y comando `/update` con verificación SHA-256, staging y rollback.
- Corregida la instalación de Windows para usar el runtime Bun compartido y apartar el ejecutable antiguo sin borrarlo.
- Render genera instaladores y manifiesto desde la versión del código desplegado.

---

## [0.0.1] — 2026-12-11

### Cambios
- Distribución ligera como paquete TypeScript ejecutado con Bun compartido, con ZIP y verificación SHA-256.
- Instaladores para Windows y Unix comprueban Bun y piden consentimiento antes de instalarlo.
- Eliminadas dependencias sin importaciones activas; Playwright Core se carga solo al solicitar login por navegador y no instala navegadores.
- Guardado automático del editor basado en debounce y limitado a cambios pendientes.
- El servidor de Render queda limitado a salud, manifiesto, instaladores y redirección al paquete.
- Versión del CLI actualizada a `0.0.1`.

---

## [1.0.0] — 2026-11-21

### 🚀 Primera Versión Oficial — Nueva Etapa de Wattpad CLI
- **Autenticación Oficial**: Inicio de sesión interactivo y creación de cuenta en Wattpad asistida mediante navegador con Playwright.
- **Menú Principal Universal**:
  1. *Buscar novelas*: Motor de búsqueda en tiempo real en Wattpad con filtros navegables por 4 flechas (género, estado, idioma, orden y contenido adulto).
  2. *Buzón*: Gestión de conversaciones, notificaciones y estado de lectura.
  3. *Biblioteca*: Catálogo de novelas guardadas con búsqueda interna y ordenamiento.
  4. *Crear historia*: Asistente interactivo en 5 pasos (metadatos, portada, clasificación, revisión y guardado local).
  5. *Mis historias*: Administración de obras, estados (*Publicada*, *Borrador*, *Local*, *Modificada*).
- **Editor de Capítulos TUI Interactivo**: Redacción y edición multilínea, contador en vivo de palabras y caracteres, auto-guardado automático, respaldos locales con timestamp y previsualización formateada (`Ctrl+P`).
- **Navegación Universal por 4 Flechas**: Soporte estricto de `↑`, `↓`, `←`, `→`, `Enter`, `Esc`, `Tab` y paleta de comandos rápida `Ctrl+P`.
- **Persistencia Soberana**: Almacenamiento local en `~/.wattpad/` sin motores de bases de datos externas.
- **Servidor de Distribución para Render**: Servidor HTTP en `src/server.ts` con endpoint `/health`, instaladores oficiales y redirección de binarios.

### 🏗️ Refactorización Arquitectónica Integral (3 Carpetas Principales)
- **Consolidación Estricta de `src/`**: Reorganización completa de las 12 carpetas dispersas anteriores en exactamente 3 carpetas de responsabilidad:
  - `core/`: Núcleo, bootstrap, configuración JSON, seguridad criptográfica, tipos compartidos, clases de error, logging y utilidades.
  - `features/`: Módulos de dominio de Wattpad CLI (`account/`, `stories/`, `chapters/`, `manuscripts/`, `documents/`, `connections/`, `publishing/`, `updates/`, `commands/`).
  - `platform/`: Adaptadores técnicos e integraciones externas (`terminal/`, `wattpad/`, `browser/`, `google/`, `filesystem/`, `sync/`, `distribution/`).
- **Cero Carpetas Residuales**: Eliminadas `api/`, `app/`, `cli/`, `commands/`, `config/`, `integrations/`, `security/`, `shared/`, `sync/`, `types/`, `utils/`, `workspace/` del nivel raíz de `src/`.
- **Configuración y Build**: Actualizado `package.json`, `tsconfig.json` con alias `@core/*`, `@features/*`, `@platform/*`, y `scripts/build-cli.ts` compilando directamente desde `src/core/bootstrap/main.ts`.

### 🔧 Corrección Crítica del Instalador de Windows (`install.ps1`)
- **Sesión de Terminal Preservada**: Encapsulación de todo el flujo en `Invoke-WattpadInstall` con captura segura de errores mediante `try/catch/finally` y retornos limpios.
- **Eliminación Total de Cierres de Proceso Anfitrión**: Eliminadas de raíz todas las llamadas a `exit`, `[Environment]::Exit()`, `$host.SetShouldExit()` o terminación forzada del shell. PowerShell, Windows Terminal y CMD permanecen completamente abiertos e interactivos tras la instalación.
- **Mensaje de Instalación Oficial**: Presentación clara con confirmación de descarga, verificación SHA-256, instalación de ejecutable, lanzador `wattpad.cmd` y PATH configurado.

### 🚫 Eliminación Total y Definitiva de Bases de Datos
- **Cero Motores de Base de Datos**: Eliminado completamente SQLite (`bun:sqlite`), el archivo `wattpad.db` y el directorio `src/database/`.
- **Arquitectura Soberana sin Base de Datos**: Sustituida por gestión ligera en memoria en tiempo de ejecución (`src/workspace/`: `StoryManager`, `ChapterManager`, `ConnectionManager`, `DocumentManager`, `SyncManager`, `SettingsManager`), documentos locales y archivos JSON estándar para configuraciones e historial.
- **Compatibilidad Total**: Búsqueda case-insensitive para historias y capítulos (`NOV-xxxx`, `CAP-xxxx`), manteniendo intactas todas las operaciones sin dependencias SQL.

### 🎨 Rediseño Visual Profesional y Ventana de Autenticación Emergente v1.1.0
- **Nueva Experiencia Visual TUI**: Interfaz minimalista inspirada en herramientas CLI profesionales de referencia (Antigravity CLI, Claude CLI) con identidad visual propia de Wattpad (`#FF6122`, `#0D0D0F`, `#17171B`, `#29292F`, `#F5F5F5`).
- **HomeView Dinámico**:
  - **Estado Desconectado**: Bienvenida elegante, estado `○ Sin conexión`, guía de inicio rápido con `/login`, `/register`, `/connect` y últimos comandos ejecutados.
  - **Estado Conectado**: Tarjeta de autor `@usuario`, métricas del catálogo local (obras y capítulos), estado de manuscritos vinculados (Word, Notepad, Google Docs) y accesos directos a operaciones principales.
- **Autenticación con Ventana Emergente Independiente**:
  - Reemplazo completo de modales de consola por una ventana gráfica dedicada controlada por Playwright.
  - Apertura centrada (1120x820) sin barras superfluas, permitiendo redimensionamiento libre, resolución de CAPTCHA y verificaciones oficiales de Wattpad.
  - Reporte de estados en tiempo real: `preparando`, `abriendo`, `esperando`, `verificando`, `guardando`, `conectado`, `cancelado`.
  - Cierre automático y limpio de la ventana emergente tras la verificación exitosa.
  - Prevención de ventanas duplicadas concurrentes.
- **Persistencia de Sesión en Segundo Plano**:
  - Estructuración de directorios en `~/.wattpad-cli/`: `browser-profile/`, `database/`, `cache/`, `logs/`, `config/`.
  - Reutilización de sesión entre reinicios de la CLI sin re-autenticación obligatoria.
  - Cierre seguro con `/logout --confirm` que elimina credenciales y el perfil local.
- **Comandos y Usabilidad**:
  - Alias `/commands` añadido como acceso directo a la ayuda clasificada.
  - Preservación completa de títulos con múltiples palabras y espacios en argumentos posicionales.
  - Búsqueda case-insensitive (`COLLATE NOCASE`) de identificadores en base de datos SQLite (`NOV-xxxx`, `CAP-xxxx`).

---

## [1.0.0] — 2026-11-19

### 🚀 Reconstrucción Funcional y Auditoría Integral v1.0.0

Reconstrucción completa de **Wattpad CLI** como una herramienta de terminal soberana y exclusivamente dedicada a gestionar una cuenta de Wattpad, novelas, capítulos, documentos y publicaciones.

### 🛡️ Autenticación Real de Wattpad con Navegador Controlado
- **Navegador Integrado con Playwright**: `/login` abre una ventana de navegador oficial dirigida a `https://www.wattpad.com/login` para que el usuario introduzca directamente sus credenciales y complete cualquier desafío de seguridad o autenticación en dos factores.
- **Detección Automática de Sesión**: Detecta cuándo la sesión ha iniciado exitosamente, valida la identidad del autor y guarda de forma persistente y segura el perfil de navegación local.
- **Registro Oficial**: Comando `/register` que abre directamente la página oficial de registro de Wattpad.
- **Cierre de Sesión Completo**: `/logout --confirm` invalida la sesión local, elimina el perfil del navegador de forma segura y restablece el estado a desconectado.
- **Cero Copia Manual de Tokens**: El usuario ya no necesita copiar manualmente cookies o tokens de la consola del navegador.

### 🧹 Eliminación de Render como Backend Funcional
- **Retirada de PostgreSQL y APIs Duplicadas**: Eliminadas todas las conexiones innecesarias a PostgreSQL, endpoints falsos de autenticación cloud (`/api/auth/start`), CRUDs de novelas remotos y almacenamiento duplicado.
- **Servidor de Distribución Puro**: El servidor web se mantiene exclusivamente para alojar y servir los instaladores (`/cli/install.ps1`, `/cli/install.sh`, `/cli/config`, `/cli/download/`) y comprobar salud (`/api/health`).
- **Eliminación de Render de `/connect`**: Render Cloud Backend ya no aparece como integración en la interfaz de usuario.
- **Persistencia Local Soberana**: Base de datos SQLite nativa (`bun:sqlite`) con integridad referencial y modo WAL.

### 📄 Administrador Documental Reconstruido (`/connect` y `/chapter import`)
- **Microsoft Word (.docx)**: Lectura nativa mediante `mammoth` y exportación con `docx`, preservando títulos y contenido íntegro.
- **Bloc de Notas (.txt)**: Lectura en UTF-8 con detección automática de separaciones de capítulos.
- **Google Docs**: Integración oficial con Google OAuth 2.0 y Drive/Docs API solicitando permisos mínimos necesarios de lectura (`documents.readonly`, `drive.readonly`).
- **Segmentación Inteligente con Vista Previa**: `/chapter import` analiza los documentos, detecta capítulos automáticamente y muestra una vista previa completa antes de incorporar los capítulos. **No publica automáticamente.**

### 📚 Gestión Real de Novelas y Capítulos
- `/stories`: Consulta novelas reales de la cuenta o muestra honestamente `No tienes novelas disponibles en esta cuenta`.
- `/story create` / `/story open` / `/story info` / `/story edit` / `/story delete`: Gestión con confirmación obligatoria `--confirm` para borrado.
- `/story privacy [public|private]`: Gestión de visibilidad pública o borrador privado.
- `/chapters`: Lista capítulos reales con conteo exacto de palabras.
- `/chapter create` / `/chapter edit` / `/chapter delete`: Gestión de capítulos con confirmación obligatoria.
- `/chapter publish`: Publicación formal en Wattpad con confirmación expresa `--confirm`.
- `/chapter status`: Consulta de estado de publicación real.

### 🔄 Actualización Real de Wattpad CLI
- `/update`: Consulta real a GitHub Releases (`api.github.com/repos/.../releases/latest`), compara versiones semánticas, muestra versión instalada, última versión, fecha, cambios y tamaño. Permite instalar con `--install` verificando SHA-256.
- Si no hay versión nueva: Muestra `Wattpad CLI está actualizado. No hay actualizaciones disponibles.` sin descargar innecesariamente.
- `/config update`: Permite configurar actualizaciones automáticas, comprobación al iniciar y canal de actualización (`stable`).

### 🎨 Rediseño Minimalista de la Interfaz
- **Línea Superior Exclusiva**:
  `WATTPAD CLI v1.0.0     ● @usuario     Conectado`
  o si está desconectado:
  `WATTPAD CLI v1.0.0     ○ Sin conexión`
- **Caja de Entrada Estilizada**: Marco minimalista con bordes redondeados (`╭`, `╯`), prompt `❯` y atajos: `? Ayuda · / Comandos · Ctrl+C Salir`.
- **Eliminación Total de Bloques Ajenos**: Sin dashboards complejos, sin asistentes conversacionales, sin tarjetas ficticias ni telemetría.

### 📥 Instalador de Windows con Barra de Progreso Real
- `installers/install.ps1`: Descarga en streaming continuo con visualización en tiempo real:
  `████████████████░░░░░░░░  65%  |  72.4 MB / 111.3 MB  |  Velocidad: 8.2 MB/s`
- Medición real de bytes y velocidad, comprobación estricta de encabezado PE `MZ` y hash SHA-256 antes de instalar.

### 🧪 Pruebas y Tipos
- 76 pruebas automatizadas aprobadas al 100% (0 fallos).
- Verificación de tipos estricta `tsc --noEmit` con 0 errores.
- Binario nativo generado y verificado con sumas SHA-256 en `dist/SHA256SUMS.txt`.
