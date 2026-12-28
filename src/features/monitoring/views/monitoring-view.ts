import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS, selectionStyle } from '../../../shared/constants/colors.constants';
import { metrics, GroupedError, ErrorFilter, LogLevel } from '../../../infrastructure/observability/metrics-service';
import { ImageService } from '../../../infrastructure/images/image-service';
import { composeViewFrame, resolveViewport, ScrollState } from '../../../platform/terminal/layout/viewport';
import { truncate, wrapText } from '../../../shared/utils/ansi';
import { formatNumber } from '../../../shared/utils/string-utils';

type MonitorTab = 'overview' | 'api' | 'images' | 'ux' | 'errors';
type FilterField = 'module' | 'level' | 'type' | 'operation' | 'date';
type DatePreset = 'all' | '1h' | '24h' | '7d' | '30d';

const TABS: Array<{ id: MonitorTab; label: string }> = [
  { id: 'overview', label: 'Resumen' },
  { id: 'api', label: 'API' },
  { id: 'images', label: 'Imágenes' },
  { id: 'ux', label: 'UX/Terminal' },
  { id: 'errors', label: 'Errores' },
];

const FILTER_FIELDS: Array<{ key: FilterField; label: string }> = [
  { key: 'module', label: 'Módulo' },
  { key: 'level', label: 'Nivel' },
  { key: 'type', label: 'Tipo' },
  { key: 'operation', label: 'Operación' },
  { key: 'date', label: 'Fecha' },
];

const LEVEL_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'todos' },
  { value: 'DEBUG', label: 'DEBUG' },
  { value: 'INFO', label: 'INFO' },
  { value: 'WARNING', label: 'WARNING' },
  { value: 'ERROR', label: 'ERROR' },
  { value: 'FATAL', label: 'FATAL' },
];

const DATE_OPTIONS: Array<{ value: DatePreset; label: string }> = [
  { value: 'all', label: 'todo' },
  { value: '1h', label: 'última hora' },
  { value: '24h', label: 'últimas 24 h' },
  { value: '7d', label: 'últimos 7 días' },
  { value: '30d', label: 'últimos 30 días' },
];

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function fmtDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

function fmtDate(iso: string | undefined): string {
  if (!iso) return 'sin fecha';
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'fecha no válida';
}

function sinceIsoFor(preset: DatePreset): string | undefined {
  if (preset === 'all') return undefined;
  const hours = preset === '1h' ? 1 : preset === '24h' ? 24 : preset === '7d' ? 24 * 7 : 24 * 30;
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

export class MonitoringView implements ViewInterface {
  public id = 'monitoring' as const;
  private tabIndex = 0;
  private selectedErrorIndex = 0;
  private inspectedFingerprint: string | null = null;
  private inspectedFallback: GroupedError | null = null;
  private pendingReset = false;
  private statusMessage = '';

  private scrolls: Record<MonitorTab, ScrollState> = {
    overview: new ScrollState(),
    api: new ScrollState(),
    images: new ScrollState(),
    ux: new ScrollState(),
    errors: new ScrollState(),
  };
  private detailScroll = new ScrollState();
  private listScroll = new ScrollState();
  private lastErrorsBodyRows = 4;
  private lastErrorsListStart = 0;

  // Filtros del registro de errores (por módulo, nivel, tipo, operación y fecha)
  private filters: { module: string; level: string; type: string; operation: string; date: DatePreset } = {
    module: '',
    level: '',
    type: '',
    operation: '',
    date: 'all',
  };
  private filterEditing = false;
  private filterFieldIndex = 0;

  constructor(private onBack: () => void) {
    this.syncRuntimeState();
  }

  public onEnter(): void {
    this.syncRuntimeState();
  }

  private syncRuntimeState(): void {
    try {
      metrics.setCacheSizeBytes(ImageService.getCacheStats().bytes);
      metrics.setConnectionStatus(SessionManager.getStatus());
    } catch {}
  }

  private currentTab(): MonitorTab {
    return TABS[this.tabIndex]!.id;
  }

  private activeScroll(): ScrollState {
    return this.scrolls[this.currentTab()];
  }

  private buildErrorFilter(): ErrorFilter {
    return {
      module: this.filters.module || undefined,
      level: (this.filters.level || undefined) as LogLevel | undefined,
      type: this.filters.type || undefined,
      operation: this.filters.operation || undefined,
      sinceIso: sinceIsoFor(this.filters.date),
    };
  }

  private optionList(field: FilterField): Array<{ value: string; label: string }> {
    if (field === 'level') return LEVEL_OPTIONS;
    if (field === 'date') return DATE_OPTIONS.map((o) => ({ value: o.value, label: o.label }));
    const all = metrics.getErrors();
    const values = field === 'module'
      ? uniqueSorted(all.map((e) => e.module))
      : field === 'type'
        ? uniqueSorted(all.map((e) => e.errorType))
        : uniqueSorted(all.map((e) => e.operation));
    return [{ value: '', label: 'todos' }, ...values.map((v) => ({ value: v, label: v }))];
  }

  private currentFilterValue(field: FilterField): string {
    if (field === 'date') return this.filters.date;
    return this.filters[field];
  }

  private cycleFilterValue(field: FilterField, direction: -1 | 1): void {
    const options = this.optionList(field);
    const current = this.currentFilterValue(field);
    const index = Math.max(0, options.findIndex((o) => o.value === current));
    const next = options[(index + direction + options.length) % options.length]!;
    if (field === 'date') this.filters.date = next.value as DatePreset;
    else this.filters[field] = next.value;
    this.selectedErrorIndex = 0;
    this.inspectedFingerprint = null;
    this.inspectedFallback = null;
    this.listScroll.reset();
    this.detailScroll.reset();
  }

  private inspectedError(): GroupedError | null {
    if (!this.inspectedFingerprint) return null;
    const live = metrics.getGroupedErrors(this.buildErrorFilter()).find((g) => g.fingerprint === this.inspectedFingerprint);
    if (live) return live;
    return this.inspectedFallback;
  }

  private renderOverview(width: number, compact: boolean): string[] {
    const o = metrics.getOverview();
    const api = o.performance.api;
    const sessionApi = o.session.apiLatency;
    const content: string[] = [];

    content.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Resumen de monitorización${COLORS.RESET}`);
    content.push(`  ${COLORS.TEXT_DIM}Métricas locales observables desde el cliente · sin telemetría remota${COLORS.RESET}`);
    content.push('');

    content.push(`  ${COLORS.BOLD}Sesión actual${COLORS.RESET}`);
    content.push(`    Solicitudes: ${o.session.requests} · Errores: ${o.session.errors} · Operaciones: ${o.session.operations}`);
    content.push(`    Latencia API sesión (avg/mediana/p50/p95/p99): ${sessionApi.avgMs} / ${sessionApi.medianMs} / ${sessionApi.p50Ms} / ${sessionApi.p95Ms} / ${sessionApi.p99Ms} ms`);
    content.push(`    Imágenes sesión: ${o.session.images.requested} solicitadas · caché ${o.session.images.cacheHits} (${o.session.images.cacheHitRatePct}%) · fallidas ${o.session.images.failed} · ${fmtBytes(o.session.images.bytesDownloaded)}`);
    content.push('');

    content.push(`  ${COLORS.BOLD}Periodo acumulado${COLORS.RESET}`);
    content.push(`    Solicitudes: ${formatNumber(o.totals.apiRequests)} · Errores: ${o.totals.apiErrors} (${o.totals.errorRatePct}%) · Avisos: ${o.totals.warnings} · Canceladas: ${o.totals.cancelled} · Reintentos: ${o.totals.retries}`);
    content.push(`    API (avg/mediana/p50/p95/p99/min/max): ${api.avgMs} / ${api.medianMs} / ${api.p50Ms} / ${api.p95Ms} / ${api.p99Ms} / ${api.minMs} / ${api.maxMs} ms`);
    content.push(`    Fallos API → timeout ${o.totals.timeouts} · conexión ${o.totals.connectionErrors} · respuestas inválidas ${o.totals.invalidResponses} · 429 ${o.totals.rateLimited} · HTTP ${o.failures.httpErrors}`);
    content.push(`    Imágenes: descargadas ${o.totals.downloads} (${fmtBytes(o.images.bytesDownloaded)}) · caché ${o.images.cacheHitRatePct}% · fallidas ${o.images.failed} · decode fallido ${o.images.decodeFailed} · canceladas ${o.images.cancelled}`);
    content.push(`    Descargas totales: ${fmtBytes(o.totals.bytesDownloaded)} · Operaciones fallidas registradas: ${o.failures.outcomes['http-error'] + o.failures.outcomes.timeout + o.failures.outcomes['network-error'] + o.failures.outcomes['invalid-response']}`);
    content.push('');

    content.push(`  ${COLORS.BOLD}Secciones y rendimiento${COLORS.RESET}`);
    content.push(`    Renderizado avg/p95: ${o.performance.render.avgMs} / ${o.performance.render.p95Ms} ms · Navegación avg/p95: ${o.performance.navigation.avgMs} / ${o.performance.navigation.p95Ms} ms`);
    content.push(`    Descarga de imágenes avg/p95: ${o.performance.imagesDownload.avgMs} / ${o.performance.imagesDownload.p95Ms} ms`);
    if (o.slowestOperations.length === 0) {
      content.push(`    ${COLORS.TEXT_MUTED}Operaciones más lentas: sin muestras todavía.${COLORS.RESET}`);
    } else {
      content.push(`    Operaciones más lentas (p95 / avg · n):`);
      for (const op of o.slowestOperations) {
        content.push(`      ${COLORS.TEXT_MUTED}${truncate(op.operation, 28).padEnd(28)}${COLORS.RESET} p95 ${op.p95Ms} ms · avg ${op.avgMs} ms · n=${op.count}`);
      }
    }
    content.push('');

    content.push(`  ${COLORS.BOLD}Recursos locales y estado${COLORS.RESET}`);
    content.push(`    Ejecución: ${fmtDuration(o.period.uptimeMs)} · Último inicio: ${fmtDate(o.period.sessionStartedAt)} · Sesiones: ${o.period.sessionsRecorded}`);
    content.push(`    Memoria del cliente: RSS ${fmtBytes(o.resources.rssBytes)} · Heap ${fmtBytes(o.resources.heapUsedBytes)}/${fmtBytes(o.resources.heapTotalBytes)}`);
    const cpuText = o.resources.cpuUserMs !== null && o.resources.cpuSystemMs !== null
      ? `usuario ${o.resources.cpuUserMs} ms · sistema ${o.resources.cpuSystemMs} ms`
      : 'no disponible en esta plataforma';
    content.push(`    CPU del cliente: ${cpuText}`);
    content.push(`    App: ${o.status.app} · Conexión: ${o.status.connection} · Caché de imágenes: ${fmtBytes(o.resources.cacheSizeBytes)} (${o.status.cache})`);
    content.push(`    Errores registrados: ${o.totals.recordedErrors}`);
    content.push('');

    content.push(`  ${COLORS.BOLD}Terminal${COLORS.RESET}`);
    content.push(`    ${o.terminal.terminalName} · ${o.terminal.platform} · ${o.terminal.columns}×${o.terminal.rows}`);
    content.push(`    Protocolo: ${o.terminal.protocol} · TrueColor: ${o.terminal.trueColor ? 'sí' : 'no'} · Mouse: ${o.terminal.mouseEnabled ? 'sí' : 'no'}`);
    content.push(`    ${COLORS.TEXT_DIM}Nota: solo métricas observables desde el cliente; no se inventa CPU/RAM interna de Wattpad.${COLORS.RESET}`);

    if (!compact && width >= 90) {
      // En terminales amplias no hace falta compactar: el scroll muestra todo igualmente.
    }
    return content;
  }

  private renderApi(): string[] {
    const content: string[] = [];
    const byOp = metrics.getApiStatsByOperation();
    const entries = Object.entries(byOp).sort((a, b) => b[1].p95Ms - a[1].p95Ms);
    const outcomes = metrics.getOutcomeBreakdown();
    const session = outcomes.session;

    content.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Rendimiento de API por operación${COLORS.RESET}`);
    content.push(`  ${COLORS.TEXT_DIM}Percentiles reales medidos desde el cliente (sin cookies, tokens ni contenido privado).${COLORS.RESET}`);
    content.push('');
    content.push(`  ${COLORS.BOLD}Resultados (periodo)${COLORS.RESET}`);
    content.push(`    ok ${outcomes.outcomes.ok} · HTTP ${outcomes.httpErrors} · timeout ${outcomes.outcomes.timeout} · red ${outcomes.outcomes['network-error']} · inválidas ${outcomes.invalidResponses} · 429 ${outcomes.rateLimited} · canceladas ${outcomes.cancelled}`);
    content.push(`  ${COLORS.BOLD}Sesión actual${COLORS.RESET}`);
    const sl = session.latency;
    content.push(`    ok ${session.ok} · errores ${session.errors} · canceladas ${session.cancelled} · avg/mediana/p50/p95/p99/min/max ${sl.avgMs}/${sl.medianMs}/${sl.p50Ms}/${sl.p95Ms}/${sl.p99Ms}/${sl.minMs}/${sl.maxMs} ms`);
    content.push('');

    if (entries.length === 0) {
      content.push(`  ${COLORS.TEXT_MUTED}Aún no se han registrado solicitudes de API.${COLORS.RESET}`);
    } else {
      for (const [op, s] of entries) {
        content.push(`  ${COLORS.ORANGE}${truncate(op, 22).padEnd(22)}${COLORS.RESET} n=${s.count} avg=${s.avgMs}ms med=${s.medianMs}ms p50=${s.p50Ms}ms p95=${s.p95Ms}ms p99=${s.p99Ms}ms err=${s.errors}`);
        content.push(`     ${COLORS.TEXT_DIM}min=${s.minMs}ms · max=${s.maxMs}ms · 429=${s.rateLimited} · timeout=${s.timeouts} · reintentos=${s.retries} · ${fmtBytes(s.bytes)}${COLORS.RESET}`);
      }
    }
    return content;
  }

  private renderImages(): string[] {
    const img = metrics.getImageSummary();
    const info = ImageService.getGraphicsInfo();
    const runtime = ImageService.getRuntimeConfig();
    const content: string[] = [
      `  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Rendimiento gráfico e imágenes${COLORS.RESET}`,
      `  ${COLORS.TEXT_DIM}Pipeline real: decodificación, reescalado de alta calidad y renderizado por protocolo.${COLORS.RESET}`,
      '',
      `  Protocolo efectivo: ${info.protocol.toUpperCase()}${info.isWindowsTerminal ? ' (Windows Terminal)' : ''} · Calidad runtime: ${runtime.quality} · TTL caché: ${runtime.cacheTtlDays} días`,
      '',
      `  Solicitadas:      ${img.requested}`,
      `  Descargadas:      ${img.downloaded} (${fmtBytes(img.bytesDownloaded)})`,
      `  Aciertos caché:   ${img.cacheHits} (${img.cacheHitRatePct}%)`,
      `  Fallidas:         ${img.failed}  ·  Decode fallido: ${img.decodeFailed}  ·  Canceladas: ${img.cancelled}`,
      `  Redescargas:      ${img.redownloaded}`,
      '',
      `  ${COLORS.BOLD}Tiempos por etapa (avg / mediana / p95 / p99 / min / max)${COLORS.RESET}`,
      `  Descarga red:     ${img.downloadLatency.avgMs} / ${img.downloadLatency.medianMs} / ${img.downloadLatency.p95Ms} / ${img.downloadLatency.p99Ms} / ${img.downloadLatency.minMs} / ${img.downloadLatency.maxMs} ms`,
      `  Decodificación:   ${img.decodeLatency.avgMs} / ${img.decodeLatency.medianMs} / ${img.decodeLatency.p95Ms} / ${img.decodeLatency.p99Ms} / ${img.decodeLatency.minMs} / ${img.decodeLatency.maxMs} ms`,
      `  Conversión:       ${img.convertLatency.avgMs} / ${img.convertLatency.medianMs} / ${img.convertLatency.p95Ms} / ${img.convertLatency.p99Ms} / ${img.convertLatency.minMs} / ${img.convertLatency.maxMs} ms`,
      `  Renderizado:      ${img.renderLatency.avgMs} / ${img.renderLatency.medianMs} / ${img.renderLatency.p95Ms} / ${img.renderLatency.p99Ms} / ${img.renderLatency.minMs} / ${img.renderLatency.maxMs} ms`,
      '',
      `  Protocolos:       ${Object.entries(img.protocols).map(([k, v]) => `${k}:${v}`).join(' · ') || 'sin datos'}`,
      `  Tipos:            ${Object.entries(img.types).map(([k, v]) => `${k}:${v}`).join(' · ') || 'sin datos'}`,
      '',
      `  ${COLORS.TEXT_DIM}Cada muestra individual (formato, colores, algoritmo y calidad) aparece en la vista previa de imagen y en la exportación JSON/CSV.${COLORS.RESET}`,
    ];
    return content;
  }

  private renderUx(width: number, height: number): string[] {
    const ux = metrics.getUxSummary();
    const term = metrics.getOverview().terminal;
    const line = (label: string, s: { avgMs: number; medianMs: number; p95Ms: number; p99Ms: number; minMs: number; maxMs: number; count: number }) =>
      `  ${label.padEnd(16)} avg ${s.avgMs} ms · med ${s.medianMs} · p95 ${s.p95Ms} · p99 ${s.p99Ms} · min ${s.minMs} · max ${s.maxMs} · n=${s.count}`;
    return [
      `  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Experiencia de usuario y terminal${COLORS.RESET}`,
      '',
      '  ' + COLORS.BOLD + 'Tiempos por sección' + COLORS.RESET,
      line('Navegación', ux.navigation),
      line('Búsqueda', ux.search),
      line('Detalle historia', ux.storyDetail),
      line('Capítulo', ux.chapter),
      line('Partes', ux.part),
      line('Renderizado', ux.render),
      line('Controles', ux.control),
      '',
      `  ${COLORS.BOLD}Contadores${COLORS.RESET}`,
      `  Scroll: ${ux.counters.scrollEvents} eventos · fallos: ${ux.counters.scrollFailures} · Navegación: ${ux.counters.navigationEvents} (errores ${ux.counters.navigationErrors})`,
      `  Redimensionado: ${ux.counters.resizeEvents} · renders obsoletos descartados: ${ux.counters.staleRendersDiscarded} · errores render: ${ux.counters.renderErrors} · ANSI: ${ux.counters.ansiErrors}`,
      `  Canceladas: ${ux.counters.cancelledOperations} · avisos: ${ux.counters.warnings} · reintentos: ${ux.counters.retries}`,
      '',
      `  ${COLORS.BOLD}Terminal actual${COLORS.RESET}`,
      `  ${term.terminalName} · ${term.platform} · ${term.columns}×${term.rows} (vista ${width}×${height})`,
      `  Protocolo: ${term.protocol} · TrueColor: ${term.trueColor ? 'sí' : 'no'} · Mouse: ${term.mouseEnabled ? 'sí' : 'no'} · Buffer alternativo: ${term.altBufferActive ? 'sí' : 'no'}`,
    ];
  }

  private renderErrors(width: number): string[] {
    const filter = this.buildErrorFilter();
    const grouped = metrics.getGroupedErrors(filter);
    const activeStyle = selectionStyle();
    const content: string[] = [];

    content.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Registro de errores (${grouped.length} grupos)${COLORS.RESET}`);
    const filterSummary = [
      `módulo=${this.filters.module || 'todos'}`,
      `nivel=${this.filters.level || 'todos'}`,
      `tipo=${this.filters.type || 'todos'}`,
      `operación=${this.filters.operation || 'todos'}`,
      `fecha=${DATE_OPTIONS.find((d) => d.value === this.filters.date)?.label || 'todo'}`,
    ].join(' · ');
    content.push(`  ${COLORS.TEXT_MUTED}Filtros:${COLORS.RESET} ${truncate(filterSummary, Math.max(16, width - 10))} ${COLORS.TEXT_DIM}[F ${this.filterEditing ? 'cerrar filtros' : 'editar filtros'}]${COLORS.RESET}`);
    if (this.filterEditing) {
      FILTER_FIELDS.forEach((field, idx) => {
        const focused = idx === this.filterFieldIndex;
        const options = this.optionList(field.key);
        const value = this.currentFilterValue(field.key);
        const label = options.find((o) => o.value === value)?.label || value || 'todos';
        const arrow = focused ? `${COLORS.ORANGE}❯${COLORS.RESET}` : ' ';
        const style = focused ? `${COLORS.BOLD}${COLORS.TEXT_MAIN}` : COLORS.TEXT_MUTED;
        content.push(`  ${arrow} ${style}${field.label.padEnd(10)}${COLORS.RESET} ${COLORS.ORANGE}‹${COLORS.RESET} ${truncate(label, Math.max(10, width - 26))} ${COLORS.ORANGE}›${COLORS.RESET}`);
      });
      content.push(`  ${COLORS.TEXT_DIM}↑↓ Campo · ←→ Valor · Esc Cerrar filtros${COLORS.RESET}`);
    }
    content.push(`  ${COLORS.TEXT_DIM}Sanitizado automáticamente (sin tokens, cookies ni contenido privado).${COLORS.RESET}`, '');
    this.lastErrorsListStart = content.length;

    if (grouped.length === 0) {
      const hasFilters = Boolean(this.filters.module || this.filters.level || this.filters.type || this.filters.operation || this.filters.date !== 'all');
      content.push(`  ${COLORS.SUCCESS}${hasFilters ? 'No hay errores que coincidan con los filtros.' : 'No hay errores registrados.'}${COLORS.RESET}`);
    } else {
      this.selectedErrorIndex = Math.max(0, Math.min(this.selectedErrorIndex, grouped.length - 1));
      grouped.forEach((g, idx) => {
        const isSel = idx === this.selectedErrorIndex;
        const rowText = `[${g.level}] ${g.module}/${g.operation} (${g.count}×) · ${truncate(g.message, Math.max(12, width - 42))}`;
        if (isSel) {
          content.push(`  ${activeStyle} ${COLORS.ORANGE}❯${COLORS.RESET}${activeStyle} ${rowText} ${COLORS.RESET}`);
        } else {
          content.push(`     ${COLORS.TEXT_MUTED}${rowText}${COLORS.RESET}`);
        }
      });
    }
    return content;
  }

  private renderErrorDetail(width: number): string[] {
    const g = this.inspectedError();
    if (!g) return [`  ${COLORS.TEXT_MUTED}El error seleccionado ya no está disponible con los filtros actuales.${COLORS.RESET}`];
    const content: string[] = [
      `  ${COLORS.BOLD}${COLORS.WARNING}[${g.level}] ${g.module}/${g.operation}${COLORS.RESET}`,
      `  ${COLORS.TEXT_MUTED}Tipo:${COLORS.RESET} ${g.errorType}${g.code !== undefined ? `  ·  Código: ${g.code}` : ''}  ·  ${COLORS.TEXT_MUTED}Ocurrencias:${COLORS.RESET} ${g.count}`,
      `  ${COLORS.TEXT_DIM}Primera: ${fmtDate(g.firstSeen)} · Última: ${fmtDate(g.lastSeen)}${COLORS.RESET}`,
      '',
      ...wrapText(g.message, Math.max(16, width - 6)).map((l) => `  ${COLORS.TEXT_MAIN}${l}${COLORS.RESET}`),
      '',
      `  ${COLORS.TEXT_MUTED}Muestras recientes (${g.samples.length} de ${g.count}, sanitizadas):${COLORS.RESET}`,
    ];
    for (const s of g.samples) {
      content.push(`    ${COLORS.TEXT_DIM}#${s.id} · ${fmtDate(s.timestamp)}${COLORS.RESET}`);
      if (s.context) {
        for (const wrapped of wrapText(JSON.stringify(s.context), Math.max(16, width - 10))) {
          content.push(`      ${COLORS.TEXT_DIM}${wrapped}${COLORS.RESET}`);
        }
      }
    }
    content.push('', `  ${COLORS.TEXT_DIM}Esc vuelve a la lista de errores.${COLORS.RESET}`);
    return content;
  }

  public render(width: number, height: number): string[] {
    const viewport = resolveViewport(width, height);
    const { compact } = viewport;
    const header = HeaderComponent.render({ width, connectedUser: SessionManager.getUsername(), height });
    const footerHints = this.pendingReset
      ? ['Enter Confirmar', 'Esc Cancelar']
      : this.inspectedFingerprint
        ? ['↑↓ Scroll', 'Esc Lista errores']
        : this.filterEditing
          ? ['↑↓ Campo', '←→ Valor', 'Esc Aplicar filtros']
          : this.currentTab() === 'errors'
            ? ['←→ Pestaña', '↑↓ Elegir', 'Enter Detalle', 'F Filtros', 'E Exportar', 'X Reiniciar', 'Esc Volver']
            : ['←→ Pestaña', '↑↓ Scroll', 'R Actualizar', 'E Exportar', 'X Reiniciar', 'Esc Volver'];
    const footer = FooterComponent.render(footerHints, width, height);

    const activeStyle = selectionStyle();
    const tabBar = TABS.map((t, idx) =>
      idx === this.tabIndex
        ? `${activeStyle} ${t.label} ${COLORS.RESET}`
        : `${COLORS.TEXT_DIM} ${t.label} ${COLORS.RESET}`,
    ).join(' ');
    const top = [
      ...header,
      `  ${truncate(tabBar, Math.max(20, width - 4))}`,
      ...(this.statusMessage ? [`  ${COLORS.INFO}${truncate(this.statusMessage, Math.max(16, width - 4))}${COLORS.RESET}`] : []),
    ];

    let content: string[];
    let scroll = this.activeScroll();
    let focusedTab = true;

    if (this.pendingReset) {
      content = [
        `  ${COLORS.WARNING}${COLORS.BOLD}¿Reiniciar métricas y registro de errores locales?${COLORS.RESET}`,
        '',
        `  ${COLORS.TEXT_MUTED}No se eliminará la sesión, configuración, caché ni manuscritos.${COLORS.RESET}`,
        `  ${COLORS.ORANGE}Enter${COLORS.RESET} Confirmar   ${COLORS.ORANGE}Esc${COLORS.RESET} Cancelar`,
      ];
      scroll = this.detailScroll;
      scroll.reset();
      focusedTab = false;
    } else if (this.inspectedFingerprint) {
      content = this.renderErrorDetail(width);
      scroll = this.detailScroll;
      focusedTab = false;
    } else {
      switch (this.currentTab()) {
        case 'overview':
          content = this.renderOverview(width, compact);
          break;
        case 'api':
          content = this.renderApi();
          break;
        case 'images':
          content = this.renderImages();
          break;
        case 'ux':
          content = this.renderUx(width, height);
          break;
        default:
          content = this.renderErrors(width);
          break;
      }
    }

    // Filas disponibles para el cuerpo: el marco completo mide height - 1.
    const bodyRows = Math.max(1, viewport.frameRows - top.length - footer.length);
    scroll.update(content.length, bodyRows);
    if (focusedTab && this.currentTab() === 'errors' && !this.inspectedFingerprint) {
      this.lastErrorsBodyRows = bodyRows;
      this.ensureSelectedErrorVisible();
    }
    const body = content.slice(scroll.offset, scroll.offset + bodyRows);

    return composeViewFrame({
      width,
      height,
      header: top,
      body,
      footer,
      fill: true,
    });
  }

  private ensureSelectedErrorVisible(): void {
    const scroll = this.scrolls.errors;
    const listStart = this.lastErrorsListStart;
    const rows = this.lastErrorsBodyRows;
    const firstVisible = scroll.offset - listStart;
    const lastVisible = firstVisible + rows - 1;
    if (this.selectedErrorIndex < firstVisible) {
      scroll.scrollTo(listStart + this.selectedErrorIndex);
    } else if (this.selectedErrorIndex > lastVisible) {
      scroll.scrollTo(listStart + this.selectedErrorIndex - rows + 1);
    }
  }

  public handleKey(event: KeyPressEvent): void {
    if (this.pendingReset) {
      if (event.key === 'enter') {
        metrics.reset();
        this.pendingReset = false;
        this.selectedErrorIndex = 0;
        this.inspectedFingerprint = null;
        this.inspectedFallback = null;
        this.detailScroll.reset();
        for (const s of Object.values(this.scrolls)) s.reset();
        this.statusMessage = 'Métricas y errores locales reiniciados. Sesión, configuración y manuscritos intactos.';
      } else if (event.key === 'escape') {
        this.pendingReset = false;
        this.statusMessage = 'Reinicio cancelado.';
      }
      return;
    }

    if (this.inspectedFingerprint) {
      if (event.key === 'escape') {
        this.inspectedFingerprint = null;
        this.inspectedFallback = null;
        this.detailScroll.reset();
        return;
      }
      this.detailScroll.handleKey(event.key);
      return;
    }

    if (this.filterEditing) {
      if (event.key === 'escape') {
        this.filterEditing = false;
        return;
      }
      if (event.key === 'up' || event.key === 'wheel-up') {
        this.filterFieldIndex = (this.filterFieldIndex - 1 + FILTER_FIELDS.length) % FILTER_FIELDS.length;
        return;
      }
      if (event.key === 'down' || event.key === 'wheel-down') {
        this.filterFieldIndex = (this.filterFieldIndex + 1) % FILTER_FIELDS.length;
        return;
      }
      if (event.key === 'left') {
        this.cycleFilterValue(FILTER_FIELDS[this.filterFieldIndex]!.key, -1);
        return;
      }
      if (event.key === 'right' || event.key === 'enter') {
        this.cycleFilterValue(FILTER_FIELDS[this.filterFieldIndex]!.key, 1);
        return;
      }
      return;
    }

    if (event.key === 'escape') {
      this.onBack();
      return;
    }
    if (event.key === 'left') {
      this.tabIndex = (this.tabIndex - 1 + TABS.length) % TABS.length;
      return;
    }
    if (event.key === 'right' || event.key === 'tab') {
      this.tabIndex = (this.tabIndex + 1) % TABS.length;
      return;
    }
    if (event.key.toLowerCase() === 'r' && !event.ctrl) {
      this.syncRuntimeState();
      this.statusMessage = 'Métricas actualizadas.';
      return;
    }
    if (event.key.toLowerCase() === 'e' && !event.ctrl) {
      try {
        const file = metrics.exportDiagnosticToFile('json');
        this.statusMessage = `Exportado JSON: ${file}`;
      } catch (error) {
        this.statusMessage = error instanceof Error ? error.message : 'No se pudo exportar.';
      }
      return;
    }
    if (event.key.toLowerCase() === 'x' && !event.ctrl) {
      this.pendingReset = true;
      return;
    }

    if (this.currentTab() === 'errors') {
      if (event.key.toLowerCase() === 'f' && !event.ctrl) {
        this.filterEditing = true;
        this.filterFieldIndex = 0;
        return;
      }
      const grouped = metrics.getGroupedErrors(this.buildErrorFilter());
      if (grouped.length === 0) return;
      if (event.key === 'up' || event.key === 'wheel-up') {
        this.selectedErrorIndex = Math.max(0, this.selectedErrorIndex - (event.key === 'wheel-up' ? 3 : 1));
      } else if (event.key === 'down' || event.key === 'wheel-down') {
        this.selectedErrorIndex = Math.min(grouped.length - 1, this.selectedErrorIndex + (event.key === 'wheel-down' ? 3 : 1));
      } else if (event.key === 'pageup') {
        this.selectedErrorIndex = Math.max(0, this.selectedErrorIndex - Math.max(1, this.lastErrorsBodyRows - 1));
      } else if (event.key === 'pagedown') {
        this.selectedErrorIndex = Math.min(grouped.length - 1, this.selectedErrorIndex + Math.max(1, this.lastErrorsBodyRows - 1));
      } else if (event.key === 'home') {
        this.selectedErrorIndex = 0;
      } else if (event.key === 'end') {
        this.selectedErrorIndex = grouped.length - 1;
      } else if (event.key === 'enter') {
        const target = grouped[Math.max(0, Math.min(this.selectedErrorIndex, grouped.length - 1))]!;
        this.inspectedFingerprint = target.fingerprint;
        this.inspectedFallback = target;
        this.detailScroll.reset();
      }
      return;
    }

    this.activeScroll().handleKey(event.key);
  }
}
