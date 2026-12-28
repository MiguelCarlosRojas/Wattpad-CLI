import { metrics } from './metrics-service';
import { formatNumber } from '../../shared/utils/string-utils';
import { isDeveloperBuild } from '../../shared/config/build-flavor';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  return `${min}m ${sec % 60}s`;
}

export function runDevCommand(args: string[]): void {
  if (!isDeveloperBuild()) {
    console.error('\n  Comando desconocido. Usa `wattpad --help` para ver los comandos disponibles.\n');
    process.exit(1);
  }
  const area = (args[0] || '').toLowerCase();
  if (!area || area === '--help' || area === '-h' || area === 'help') {
    console.log('\n  WATTPAD CLI — HERRAMIENTAS DE DESARROLLADOR (BUILD_FLAVOR=developer)\n');
    console.log('    wattpad dev metrics [overview]     : Resumen general de métricas locales');
    console.log('    wattpad dev metrics api            : Latencias y errores de API');
    console.log('    wattpad dev metrics images         : Rendimiento y caché de imágenes');
    console.log('    wattpad dev metrics performance    : Métricas de renderizado, navegación y UX');
    console.log('    wattpad dev metrics errors         : Registro agrupado y sanitizado de errores');
    console.log('    wattpad dev metrics export [--csv] : Exportar diagnóstico en ~/.wattpad/dev/metrics/exports');
    console.log('    wattpad dev metrics reset --yes    : Limpiar métricas de desarrollo');
    console.log('    wattpad dev metrics doctor         : Estado y rutas del entorno de monitorización\n');
    return;
  }
  if (area === 'metrics') {
    runMetricsCommand(args.slice(1));
    return;
  }
  console.error(`\n  Subcomando de desarrollo desconocido: ${args[0]}\n  Usa \`wattpad dev --help\` para ver las herramientas disponibles.\n`);
  process.exit(1);
}

export function runMetricsCommand(args: string[]): void {
  if (!isDeveloperBuild()) {
    console.error('\n  Comando desconocido. Usa `wattpad --help` para ver los comandos disponibles.\n');
    process.exit(1);
  }
  const sub = (args[0] || 'overview').toLowerCase();

  if (sub === 'reset') {
    if (!args.includes('--yes') && !args.includes('-y')) {
      console.log('\n  Para borrar únicamente las métricas y errores de desarrollo (sin tocar sesión, manuscritos ni configuración), ejecuta:');
      console.log('    wattpad dev metrics reset --yes\n');
      return;
    }
    metrics.reset();
    console.log('\n  Métricas y errores locales reiniciados. Sesión, configuración, caché y manuscritos intactos.\n');
    return;
  }

  if (sub === 'export') {
    const format = args.includes('--csv') ? 'csv' : 'json';
    const file = metrics.exportDiagnosticToFile(format);
    console.log(`\n  Diagnóstico sanitizado exportado en (${format.toUpperCase()}):\n    ${file}\n`);
    return;
  }

  if (sub === 'api') {
    const byOp = metrics.getApiStatsByOperation();
    console.log('\n  WATTPAD CLI — MÉTRICAS DE API (observadas desde el cliente)\n');
    const entries = Object.entries(byOp);
    if (entries.length === 0) {
      console.log('  Aún no hay solicitudes registradas.\n');
      return;
    }
    for (const [op, s] of entries) {
      console.log(`  ${op.padEnd(22)} n=${s.count} · avg=${s.avgMs}ms · p50=${s.p50Ms}ms · p95=${s.p95Ms}ms · p99=${s.p99Ms}ms · err=${s.errors} · 429=${s.rateLimited} · bytes=${formatBytes(s.bytes)}`);
    }
    console.log('\n  Nota: No representa CPU/RAM interna de los servidores de Wattpad.\n');
    return;
  }

  if (sub === 'images') {
    const img = metrics.getImageSummary();
    console.log('\n  WATTPAD CLI — MÉTRICAS DE IMÁGENES\n');
    console.log(`  Solicitadas:     ${img.requested}`);
    console.log(`  Descargadas:     ${img.downloaded} (${formatBytes(img.bytesDownloaded)})`);
    console.log(`  Aciertos caché:  ${img.cacheHits} (${img.cacheHitRatePct}%)`);
    console.log(`  Fallidas:        ${img.failed} (decode=${img.decodeFailed}, canceladas=${img.cancelled})`);
    console.log(`  Tiempos (avg):   descarga=${img.downloadLatency.avgMs}ms · decodificación=${img.decodeLatency.avgMs}ms · conversión=${img.convertLatency.avgMs}ms · render=${img.renderLatency.avgMs}ms`);
    console.log(`  Protocolos:      ${JSON.stringify(img.protocols)}`);
    console.log(`  Tipos:           ${JSON.stringify(img.types)}\n`);
    return;
  }

  if (sub === 'performance') {
    const o = metrics.getOverview();
    console.log('\n  WATTPAD CLI — RENDIMIENTO Y UX\n');
    console.log(`  API (avg/p95/p99):  ${o.performance.api.avgMs}ms / ${o.performance.api.p95Ms}ms / ${o.performance.api.p99Ms}ms`);
    console.log(`  Renderizado:        ${o.performance.render.avgMs}ms (p95=${o.performance.render.p95Ms}ms)`);
    console.log(`  Navegación:         ${o.performance.navigation.avgMs}ms`);
    console.log(`  Búsqueda UX:        ${o.ux.search.avgMs}ms`);
    console.log(`  Lectura/Partes:     ${o.ux.part.avgMs}ms`);
    console.log(`  Scroll:             ${o.ux.counters.scrollEvents} eventos · fallos=${o.ux.counters.scrollFailures}`);
    console.log(`  Redimensionado:     ${o.ux.counters.resizeEvents} eventos`);
    console.log(`  Descartados:        ${o.ux.counters.staleRendersDiscarded} renderizados obsoletos\n`);
    return;
  }

  if (sub === 'errors') {
    const grouped = metrics.getGroupedErrors();
    console.log('\n  WATTPAD CLI — REGISTRO DE ERRORES (agrupados y sanitizados)\n');
    if (grouped.length === 0) {
      console.log('  No hay errores registrados.\n');
      return;
    }
    for (const g of grouped.slice(0, 20)) {
      console.log(`  [${g.level}] ${g.module}/${g.operation} (${g.count}×) · ${g.errorType}${g.code !== undefined ? ` #${g.code}` : ''}`);
      console.log(`      ${g.message}`);
    }
    console.log('');
    return;
  }

  if (sub === 'doctor') {
    const o = metrics.getOverview();
    const cfg = metrics.getConfig();
    console.log('\n  WATTPAD CLI — DIAGNÓSTICO DE MONITORIZACIÓN\n');
    console.log(`  Estado:              ${cfg.enabled ? 'ACTIVO (local)' : 'DESACTIVADO'}`);
    console.log(`  Telemetría remota:   DESACTIVADA (local por defecto)`);
    console.log(`  Nivel de registro:   ${cfg.logLevel}`);
    console.log(`  Retención:           ${cfg.retentionDays} días`);
    console.log(`  Archivo local:       ${metrics.getFilePath()}`);
    console.log(`  Errores:             ${metrics.getErrorsFilePath()}`);
    console.log(`  Sesiones:            ${metrics.getSessionsDir()}`);
    console.log(`  Muestras API/Img/UX: ${o.totals.apiRequests} / ${o.images.requested} / ${o.ux.navigation.count + o.ux.search.count + o.ux.render.count}`);
    console.log(`  Errores registrados: ${o.totals.recordedErrors}\n`);
    return;
  }

  // overview (por defecto)
  const o = metrics.getOverview();
  console.log('\n  WATTPAD CLI — MONITORIZACIÓN Y ESTADÍSTICAS (LOCAL)\n');
  console.log(`  Estado app:        ${o.status.app} · Conexión: ${o.status.connection} · Caché: ${o.status.cache}`);
  console.log(`  Ejecución:         ${formatDuration(o.period.uptimeMs)} · Sesiones: ${o.period.sessionsRecorded}`);
  console.log(`  Solicitudes API:   ${formatNumber(o.totals.apiRequests)} · Errores: ${o.totals.apiErrors} (${o.totals.errorRatePct}%)`);
  console.log(`  Latencia API:      avg=${o.performance.api.avgMs}ms · p50=${o.performance.api.p50Ms}ms · p95=${o.performance.api.p95Ms}ms · p99=${o.performance.api.p99Ms}ms`);
  console.log(`  Imágenes:          ${o.images.requested} solicitadas · ${o.images.cacheHitRatePct}% caché · ${o.images.failed} fallos`);
  console.log(`  Memoria (RSS):     ${formatBytes(o.resources.rssBytes)} · Heap: ${formatBytes(o.resources.heapUsedBytes)}`);
  if (o.resources.cpuUserMs !== null) {
    console.log(`  CPU proceso:       user=${o.resources.cpuUserMs}ms · sys=${o.resources.cpuSystemMs}ms`);
  }
  console.log(`  Descargado:        ${formatBytes(o.totals.bytesDownloaded)} · Archivo: ${metrics.getFilePath()}`);
  console.log('\n  Subcomandos: overview | api | images | performance | errors | export [--csv] | reset --yes | doctor\n');
}
