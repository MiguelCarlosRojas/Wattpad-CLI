import { APP_CONSTANTS } from '../../shared/constants/app.constants';
import { SessionManager } from '../../auth/session/session-manager';
import { WattpadApiClient } from '../wattpad/wattpad-api';
import { env } from '../../shared/config/env.config';
import { LocalStore } from '../persistence/local-store';
import { UpdateService } from '../update/update-service';
import { getTerminalGraphics } from '../../platform/terminal/graphics/terminal-capabilities';
import { buildTerminalReport } from '../../platform/terminal/diagnostics/terminal-diagnostics';
import { ImageDiskCache } from '../images/image-cache';

export type DoctorStatus = 'OK' | 'PARTIAL' | 'UNAVAILABLE' | 'UNSUPPORTED' | 'NOT_CHECKED';

const STATUS_ICON: Record<DoctorStatus, string> = {
  OK: '✓',
  PARTIAL: '◐',
  UNAVAILABLE: '!',
  UNSUPPORTED: '×',
  NOT_CHECKED: '·',
};

const totals: Record<DoctorStatus, number> = { OK: 0, PARTIAL: 0, UNAVAILABLE: 0, UNSUPPORTED: 0, NOT_CHECKED: 0 };

function report(label: string, status: DoctorStatus, detail = ''): void {
  totals[status]++;
  const padded = label.padEnd(26, ' ');
  console.log(`  ${STATUS_ICON[status]} ${padded} ${status.padEnd(12, ' ')}${detail ? ` — ${detail}` : ''}`);
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function runDoctor(): Promise<void> {
  console.log(`\n  ${APP_CONSTANTS.NAME} — DIAGNÓSTICO HONESTO\n`);
  report('Versión', 'OK', `v${APP_CONSTANTS.VERSION}`);
  report('Runtime', 'OK', `Bun ${Bun.version}`);

  const terminal = await buildTerminalReport({ probe: process.stdin.isTTY === true, probeTimeoutMs: 300 });
  report('Terminal', 'OK', `${terminal.terminalName} · TTY ${terminal.isTTY ? 'sí' : 'no'} · ${terminal.columns}×${terminal.rows}`);
  report('UTF-8', terminal.utf8.value ? 'OK' : terminal.utf8.value === false ? 'UNAVAILABLE' : 'PARTIAL',
    terminal.utf8.value === null ? terminal.utf8.detail : `${terminal.utf8.detail} (${terminal.utf8.source})`);
  report('Color de 24 bits', terminal.truecolor.value ? 'OK' : terminal.truecolor.value === false ? 'PARTIAL' : 'NOT_CHECKED',
    terminal.truecolor.value === null ? `sin declaración verificable (${terminal.truecolor.source})` : `fuente: ${terminal.truecolor.source}`);
  if (terminal.windowsTerminal.detected) {
    report('Windows Terminal', terminal.windowsTerminal.version ? 'OK' : 'PARTIAL',
      terminal.windowsTerminal.version ? `versión instalada ${terminal.windowsTerminal.version}` : 'no se pudo leer la versión AppX instalada');
  }
  if (terminal.probe.sixel !== 'skipped') {
    report('Sonda gráfica', terminal.probe.sixel === 'supported' ? 'OK' : terminal.probe.sixel === 'unsupported' ? 'UNAVAILABLE' : 'PARTIAL',
      `SIXEL ${terminal.probe.sixel}; Kitty ${terminal.probe.kitty} · ${terminal.probe.detail}`);
  }

  let localStories = 0;
  let localChapters = 0;
  let storageOk = true;
  try {
    LocalStore.loadSettings();
    const stories = LocalStore.loadMyStories();
    localStories = stories.length;
    localChapters = stories.reduce((sum, story) => sum + LocalStore.loadChapters(story.title || story.id).length, 0);
  } catch {
    storageOk = false;
  }
  report('Almacenamiento local', storageOk ? 'OK' : 'UNAVAILABLE',
    storageOk ? `${localStories} manuscritos, ${localChapters} capítulos locales` : 'no se pudo leer ~/.wattpad');
  report('Manuscritos locales', storageOk ? 'OK' : 'UNAVAILABLE',
    storageOk ? `${localStories} historias y ${localChapters} capítulos disponibles sin conexión` : 'almacenamiento local ilegible');

  // Capacidades para mostrar portadas y avatares reales de Wattpad
  const graphics = getTerminalGraphics();
  const probeConfirmedSixel = terminal.probe.sixel === 'supported' && graphics.canDecodePixels;
  const effectiveProtocol = probeConfirmedSixel ? 'sixel' : graphics.protocol;
  const imagesAvailable = probeConfirmedSixel || graphics.supportsInlineImages;
  const graphicsStatus: DoctorStatus = imagesAvailable
    ? 'OK'
    : effectiveProtocol === 'unicode'
      ? 'PARTIAL'
      : 'UNSUPPORTED';
  const protocolLabel = imagesAvailable
    ? effectiveProtocol.toUpperCase()
    : effectiveProtocol === 'unicode' ? 'Unicode/ANSI' : 'ninguno';
  const graphicsReason = probeConfirmedSixel
    ? 'la sonda del terminal confirmó SIXEL'
    : graphics.reason;
  report('Imágenes del terminal', graphicsStatus, `${protocolLabel} · ${graphicsReason}`);

  if (!graphics.canDecodePixels) {
    report('Decodificador de imágenes', 'UNSUPPORTED',
      'Bun.Image no está disponible en este runtime; las portadas solo pueden abrirse con el visor del sistema');
  } else {
    report('Decodificador de imágenes', 'OK', 'Bun.Image puede decodificar y redimensionar portadas PNG/JPEG/WebP');
  }

  try {
    const cache = new ImageDiskCache();
    const stats = cache.stats();
    report('Caché de imágenes', 'OK',
      stats.entries === 0
        ? `vacía en ${stats.root}`
        : `${stats.entries} ${stats.entries === 1 ? 'imagen' : 'imágenes'} · ${formatBytes(stats.bytes)} en ${stats.root}`);
  } catch {
    report('Caché de imágenes', 'UNAVAILABLE', 'no se pudo leer ~/.wattpad/cache/images');
  }

  const authenticated = await SessionManager.init();
  const session = SessionManager.getSession();
  const connection = SessionManager.getStatus();
  report('Sesión guardada', session ? 'OK' : 'NOT_CHECKED', session ? `@${session.username}` : 'no hay sesión guardada');
  if (!session) {
    report('Autenticación', 'NOT_CHECKED', 'inicia sesión en la aplicación para comprobar servicios personales');
  } else if (authenticated && connection === 'connected') {
    report('Autenticación', 'OK', 'sesión confirmada por Wattpad');
  } else if (connection === 'expired') {
    report('Autenticación', 'UNAVAILABLE', 'la sesión expiró y Wattpad la rechazó');
  } else {
    report('Autenticación', 'PARTIAL', `sesión conservada; estado ${connection} sin confirmación remota`);
  }

  if (session) {
    const profile = await WattpadApiClient.getProfile(session.username, session, session.userId);
    if (!profile) {
      report('Perfil', 'UNAVAILABLE', 'Wattpad no devolvió el perfil');
    } else {
      const complete = profile.followers !== undefined && profile.following !== undefined && profile.publishedStories !== undefined;
      report('Perfil', complete ? 'OK' : 'PARTIAL',
        complete ? `@${profile.username}; identidad y contadores confirmados` : `@${profile.username}; Wattpad no expuso todos los contadores`);
    }
  } else {
    report('Perfil', 'NOT_CHECKED', 'requiere sesión');
  }

  const filters = { query: 'fantasía', genre: 'Todos', status: 'all' as const, language: 'all' as const, sort: 'relevance' as const, mature: false };
  const search = await WattpadApiClient.searchStoriesResult(filters, session);
  let firstStoryId: string | null = null;
  if (!search.success) {
    report('Búsqueda', 'UNAVAILABLE', search.error);
  } else if (search.data.length === 0) {
    report('Búsqueda', 'PARTIAL', 'Wattpad respondió JSON válido sin resultados para la consulta de prueba');
  } else {
    firstStoryId = search.data[0]!.id;
    report('Búsqueda', 'OK', `${search.data.length} resultados; consulta real`);
  }

  const nextSearchPage = await WattpadApiClient.searchStoriesResult(filters, session, 20);
  report('Paginación', nextSearchPage.success ? 'OK' : 'UNAVAILABLE',
    nextSearchPage.success
      ? `${nextSearchPage.data.length} resultados en desplazamiento 20${nextSearchPage.pagination?.hasMore ? '; hay más páginas' : ''}`
      : nextSearchPage.error);

  if (session) {
    const stories = await WattpadApiClient.getPublishedStoriesResult(session);
    report('Publicaciones', stories.success ? 'OK' : 'UNAVAILABLE',
      stories.success ? `${stories.data.length} publicaciones; consulta actual` : stories.error);
  } else {
    report('Publicaciones', 'NOT_CHECKED', 'requiere sesión');
  }

  let firstPartId: string | null = null;
  if (firstStoryId) {
    const story = await WattpadApiClient.getStoryDetailsResult(firstStoryId, session);
    if (!story.success) {
      report('Detalles de historia', 'UNAVAILABLE', story.error);
      report('Capítulos', 'NOT_CHECKED', 'sin detalles verificados');
    } else {
      report('Detalles de historia', 'OK', `${story.data.parts.length} partes; consulta real`);
      if (story.data.parts[0]) {
        firstPartId = story.data.parts[0].id;
        const chapter = await WattpadApiClient.getChapterTextResult(firstPartId, 0, session);
        if (!chapter.success) report('Capítulos', 'UNAVAILABLE', chapter.error);
        else if (!chapter.data.trim()) report('Capítulos', 'PARTIAL', 'Wattpad devolvió un capítulo vacío');
        else report('Capítulos', 'OK', `${chapter.data.length} caracteres obtenidos del primer capítulo`);
      } else {
        report('Capítulos', 'PARTIAL', 'la historia de prueba no tiene capítulos');
      }
    }
  } else {
    report('Detalles de historia', 'NOT_CHECKED', 'no hay una historia de prueba verificada');
    report('Capítulos', 'NOT_CHECKED', 'no hay una historia de prueba verificada');
  }

  if (session) {
    const library = await WattpadApiClient.getLibraryResult(session);
    report('Biblioteca', library.success ? 'OK' : 'UNAVAILABLE',
      library.success
        ? (library.data.length === 0 ? '0 historias: Wattpad confirmó la biblioteca vacía' : `${library.data.length} historias; consulta actual`)
        : library.error);
  } else {
    report('Biblioteca', 'NOT_CHECKED', 'requiere sesión');
  }

  report('Comentarios', 'UNSUPPORTED',
    'no hay lector autorizado de comentarios; la CLI muestra recuentos reales y abre el capítulo oficial');
  report('Notificaciones', 'UNSUPPORTED',
    `se consultan en ${env.WATTPAD_BASE_URL}/notifications; la CLI no usa la ruta retirada`);

  if (!env.UPDATE_CHECK_ENABLED) {
    report('Actualizaciones', 'UNSUPPORTED', 'comprobación desactivada por configuración');
  } else {
    const update = await UpdateService.checkForUpdate();
    if (!update.success) report('Actualizaciones', 'UNAVAILABLE', update.error || 'GitHub no respondió');
    else if (update.updateAvailable) report('Actualizaciones', 'OK', `v${update.latestVersion} disponible; v${update.installedVersion} instalada`);
    else report('Actualizaciones', 'OK', `v${update.installedVersion} al día en canal ${env.UPDATE_CHANNEL}`);
  }

  console.log(`\n  Resumen: ${totals.OK} OK · ${totals.PARTIAL} PARTIAL · ${totals.UNAVAILABLE} UNAVAILABLE · ${totals.UNSUPPORTED} UNSUPPORTED · ${totals.NOT_CHECKED} NOT_CHECKED`);
  console.log(`  Base API configurada: ${new URL(env.WATTPAD_API_BASE_URL).host}`);
  console.log('  Las comprobaciones marcadas como UNSUPPORTED no realizan llamadas a rutas retiradas ni inventan datos.\n');
}
