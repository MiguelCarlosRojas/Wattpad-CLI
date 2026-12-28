import { afterEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  computeLatencyStats,
  isSensitiveKey,
  MetricsService,
  sanitizeContext,
  sanitizeText,
} from './metrics-service';

const tempDirs: string[] = [];
function tempMetricsFile(): { dir: string; file: string; service: MetricsService } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattpad-metrics-'));
  tempDirs.push(dir);
  const file = path.join(dir, 'metrics.json');
  const service = new MetricsService({ filePath: file, loadFromDisk: false });
  return { dir, file, service };
}

function flushAndStop(service: MetricsService): void {
  service.flushSync();
  const timer = (service as any).flushTimer;
  if (timer) {
    clearTimeout(timer);
    (service as any).flushTimer = null;
  }
}

function apiSample(overrides: Record<string, unknown> = {}) {
  return {
    operation: 'search',
    category: 'search',
    method: 'GET',
    status: 200,
    durationMs: 100,
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    outcome: 'ok' as const,
    bytes: 512,
    attempts: 1,
    retries: 0,
    ...overrides,
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('estadísticas de latencia', () => {
  it('calcula promedio, mediana, P50/P95/P99, mínimo y máximo', () => {
    const stats = computeLatencyStats([10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
    expect(stats.count).toBe(10);
    expect(stats.avgMs).toBe(55);
    expect(stats.medianMs).toBe(50);
    expect(stats.p50Ms).toBe(50);
    expect(stats.p95Ms).toBe(100);
    expect(stats.p99Ms).toBe(100);
    expect(stats.minMs).toBe(10);
    expect(stats.maxMs).toBe(100);
  });

  it('resiste valores atípicos sin contaminar mediana ni percentiles', () => {
    const stats = computeLatencyStats([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 5000]);
    expect(stats.medianMs).toBe(15);
    expect(stats.p50Ms).toBe(15);
    expect(stats.p95Ms).toBe(5000);
    expect(stats.avgMs).toBeCloseTo(467.73, 1);
    expect(stats.minMs).toBe(10);
    expect(stats.maxMs).toBe(5000);
  });

  it('ignora valores no válidos y devuelve ceros sin muestras', () => {
    expect(computeLatencyStats([])).toEqual({ count: 0, avgMs: 0, medianMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, minMs: 0, maxMs: 0 });
    expect(computeLatencyStats([Number.NaN, -5, Number.POSITIVE_INFINITY]).count).toBe(0);
    expect(computeLatencyStats([5]).p95Ms).toBe(5);
  });
});

describe('métricas de API, imágenes y UX', () => {
  it('agrupa por operación, separa sesión y periodo, y registra resultados', () => {
    const { service } = tempMetricsFile();
    service.recordApi(apiSample({ operation: 'search', durationMs: 100, outcome: 'ok', bytes: 1000 }));
    service.recordApi(apiSample({ operation: 'search', durationMs: 200, outcome: 'ok', bytes: 500 }));
    service.recordApi(apiSample({ operation: 'search', durationMs: 5000, outcome: 'rate-limited', status: 429, retries: 2, attempts: 3, bytes: 0 }));
    service.recordApi(apiSample({ operation: 'profile', durationMs: 80, outcome: 'timeout', bytes: 0 }));
    service.recordApi(apiSample({ operation: 'library', durationMs: 60, outcome: 'invalid-response', bytes: 0 }));
    service.recordApi(apiSample({ operation: 'chapter-text', durationMs: 20, outcome: 'cancelled', bytes: 0 }));

    const overview = service.getOverview();
    expect(overview.totals.apiRequests).toBe(6);
    expect(overview.totals.apiErrors).toBe(3);
    expect(overview.totals.rateLimited).toBe(1);
    expect(overview.totals.timeouts).toBe(1);
    expect(overview.totals.connectionErrors).toBe(1);
    expect(overview.totals.invalidResponses).toBe(1);
    expect(overview.totals.cancelled).toBe(1);
    expect(overview.totals.retries).toBe(2);
    expect(overview.totals.bytesDownloaded).toBe(1500);
    expect(overview.session.requests).toBe(6);
    expect(overview.session.errors).toBe(3);
    expect(overview.failures.outcomes['rate-limited']).toBe(1);
    expect(overview.failures.session.errors).toBe(3);

    const byOp = service.getApiStatsByOperation();
    expect(byOp.search!.count).toBe(3);
    expect(byOp.search!.errors).toBe(1);
    expect(byOp.search!.rateLimited).toBe(1);
    expect(byOp.search!.retries).toBe(2);
    expect(byOp.search!.bytes).toBe(1500);
    expect(byOp.search!.medianMs).toBe(200);
    expect(byOp.search!.maxMs).toBe(5000);

    const slowest = service.getSlowestOperations(2);
    expect(slowest[0]!.operation).toBe('search');
    expect(slowest[0]!.p95Ms).toBe(5000);
    expect(slowest.length).toBe(2);
  });

  it('resume imágenes con aciertos de caché, descargas, fallos y latencias separadas', () => {
    const { service } = tempMetricsFile();
    service.recordImage({
      imageType: 'cover', protocol: 'sixel', fromCache: true, ok: true,
      downloadMs: 0, decodeMs: 11, convertMs: 22, renderMs: 5, fileBytes: 9000,
      sourceWidth: 1024, sourceHeight: 1536, renderedWidth: 480, renderedHeight: 720, imageFormat: 'JPEG', quality: 'alta',
    });
    service.recordImage({
      imageType: 'avatar', protocol: 'kitty', fromCache: false, ok: true,
      downloadMs: 120, decodeMs: 8, convertMs: 0, renderMs: 3, fileBytes: 4096,
      sourceWidth: 512, sourceHeight: 512, renderedWidth: 256, renderedHeight: 256, imageFormat: 'WEBP',
    });
    service.recordImage({
      imageType: 'chapter', protocol: 'unicode', fromCache: false, ok: false, decodeFailed: true,
      downloadMs: 30, decodeMs: 0, convertMs: 0, renderMs: 0, fileBytes: 2048,
    });
    service.recordImage({
      imageType: 'background', protocol: 'iterm2', fromCache: false, ok: false, cancelled: true,
      downloadMs: 0, decodeMs: 0, convertMs: 0, renderMs: 0, fileBytes: 0,
    });
    service.recordImage({
      imageType: 'unknown', protocol: 'kitty', fromCache: false, ok: true, redownloaded: true,
      downloadMs: 60, decodeMs: 4, convertMs: 2, renderMs: 1, fileBytes: 1000,
    });

    const summary = service.getImageSummary();
    expect(summary.requested).toBe(5);
    expect(summary.cacheHits).toBe(1);
    expect(summary.downloaded).toBe(2);
    expect(summary.failed).toBe(1);
    expect(summary.cancelled).toBe(1);
    expect(summary.decodeFailed).toBe(1);
    expect(summary.redownloaded).toBe(1);
    expect(summary.cacheHitRatePct).toBe(20);
    expect(summary.bytesDownloaded).toBe(4096 + 2048 + 1000);
    expect(summary.downloadLatency.count).toBe(3);
    expect(summary.downloadLatency.avgMs).toBe(70);
    expect(summary.decodeLatency.count).toBe(3);
    expect(summary.decodeLatency.avgMs).toBe(7.67);
    expect(summary.protocols.kitty).toBe(2);
    expect(summary.types.cover).toBe(1);

    const overview = service.getOverview();
    expect(overview.session.images.requested).toBe(5);
    expect(overview.session.images.cacheHits).toBe(1);
    expect(overview.session.images.failed).toBe(1);
    expect(overview.totals.downloads).toBe(2);
  });

  it('registra UX y contadores, incluidos scroll y redimensionado', () => {
    const { service } = tempMetricsFile();
    service.recordUx({ category: 'render', name: 'frame', durationMs: 12.345, extra: { rows: 20, token: 'no-guardar' } });
    service.recordUx({ category: 'navigation', name: 'go', durationMs: 40 });
    service.recordUx({ category: 'search', name: 'searchStories', durationMs: 150 });
    service.recordCounter('scrollEvents', 3);
    service.recordCounter('scrollFailures', 1);
    service.recordCounter('resizeEvents', 2);
    service.recordCounter('staleRendersDiscarded');
    service.updateTerminalSnapshot({ terminalName: 'xterm', protocol: 'sixel', mouseEnabled: true });

    const ux = service.getUxSummary();
    expect(ux.render.avgMs).toBe(12.35);
    expect(ux.navigation.count).toBe(1);
    expect(ux.search.count).toBe(1);
    expect(ux.counters.scrollEvents).toBe(3);
    expect(ux.counters.scrollFailures).toBe(1);
    expect(ux.counters.resizeEvents).toBe(2);
    expect(ux.counters.staleRendersDiscarded).toBe(1);

    const overview = service.getOverview();
    expect(overview.terminal.terminalName).toBe('xterm');
    expect(overview.terminal.mouseEnabled).toBe(true);
    expect(overview.terminal.resizeEvents).toBe(2);
    expect(overview.serverObservability.wattpadInternalMetrics).toBe('unavailable');
    expect(overview.resources.cpuUserMs === null || typeof overview.resources.cpuUserMs === 'number').toBe(true);
  });

  it('deja de registrar cuando está desactivado y nunca habilita telemetría remota', () => {
    const { service } = tempMetricsFile();
    service.configure({ enabled: false });
    service.recordApi(apiSample());
    service.recordError({ module: 'm', operation: 'o', message: 'x' });
    expect(service.getOverview().totals.apiRequests).toBe(0);
    expect(service.getErrors()).toHaveLength(0);
    service.configure({ remoteTelemetryEnabled: true } as any);
    expect(service.getConfig().remoteTelemetryEnabled).toBe(false);
    service.configure({ retentionDays: 0, maxSamples: 1, maxErrors: 1, enabled: true });
    const config = service.getConfig();
    expect(config.retentionDays).toBe(1);
    expect(config.maxSamples).toBe(10);
    expect(config.maxErrors).toBe(10);
    expect(config.remoteTelemetryEnabled).toBe(false);
  });
});

describe('errores, agrupación y filtros', () => {
  it('respeta niveles, agrupa repeticiones y conserva ocurrencias individuales', () => {
    const { service } = tempMetricsFile();
    expect(service.recordError({ module: 'api', operation: 'search', level: 'DEBUG', message: 'oculto' })).toBeNull();
    expect(service.recordError({ module: 'api', operation: 'search', level: 'INFO', message: 'oculto' })).toBeNull();

    for (let i = 0; i < 7; i++) {
      service.recordError({
        module: 'api', operation: 'search', level: 'ERROR', message: `fallo repetido ${i}`,
        code: 500, errorType: 'server-error', context: { attempt: i + 1 },
      });
    }
    service.recordError({ module: 'updater', operation: 'install', level: 'WARNING', message: 'aviso', errorType: 'warn' });
    service.recordError({ module: 'images', operation: 'decode', level: 'FATAL', message: 'fatal', errorType: 'fatal', code: 'E1' });

    expect(service.getErrors()).toHaveLength(9);
    const grouped = service.getGroupedErrors();
    expect(grouped).toHaveLength(3);
    expect(grouped[0]!.count).toBe(7);
    expect(grouped[0]!.samples).toHaveLength(5);
    expect(grouped[0]!.firstSeen <= grouped[0]!.lastSeen).toBe(true);
    expect(grouped[0]!.fingerprint).toContain('api:search:server-error:500');

    expect(service.getErrors({ module: 'API' })).toHaveLength(7);
    expect(service.getErrors({ level: 'WARNING' })).toHaveLength(1);
    expect(service.getErrors({ type: 'fatal' })).toHaveLength(1);
    expect(service.getErrors({ operation: 'decode' })).toHaveLength(1);
    expect(service.getErrors({ sinceIso: new Date(Date.now() + 60_000).toISOString() })).toHaveLength(0);
    expect(service.getErrors({ untilIso: new Date(Date.now() - 60_000).toISOString() })).toHaveLength(0);
    expect(service.getErrors({ module: 'api', level: 'ERROR', type: 'server-error', operation: 'search' })).toHaveLength(7);

    const overview = service.getOverview();
    expect(overview.totals.warnings).toBe(1);
    expect(overview.totals.recordedErrors).toBe(9);
  });

  it('anexa errores con logLevel configurable', () => {
    const { service } = tempMetricsFile();
    service.configure({ logLevel: 'DEBUG' });
    expect(service.recordError({ module: 'm', operation: 'o', level: 'DEBUG', message: 'd' })).not.toBeNull();
    expect(service.recordError({ module: 'm', operation: 'o', level: 'FATAL', message: 'f' })).not.toBeNull();
    expect(service.getErrors({ level: 'DEBUG' })).toHaveLength(1);
  });
});

describe('privacidad y sanitización', () => {
  it('detecta claves sensibles sin confundir métricas numéricas seguras', () => {
    expect(isSensitiveKey('token')).toBe(true);
    expect(isSensitiveKey('password')).toBe(true);
    expect(isSensitiveKey('cookie')).toBe(true);
    expect(isSensitiveKey('sessionId')).toBe(true);
    expect(isSensitiveKey('authorization')).toBe(true);
    expect(isSensitiveKey('contentBytes')).toBe(false);
    expect(isSensitiveKey('bodyRows')).toBe(false);
    expect(isSensitiveKey('durationMs')).toBe(false);
  });

  it('elimina tokens, cookies y contraseñas del texto y del contexto', () => {
    expect(sanitizeText('Bearer abc.def-123')).toBe('[REDACTED]');
    expect(sanitizeText('token super-secreto')).toBe('[REDACTED]');
    expect(sanitizeText('sessionid=xyz123; path=/')).not.toContain('xyz123');
    expect(sanitizeText('https://x.test/?token=abc&lang=es')).toBe('https://x.test/?token=[REDACTED]&lang=es');
    expect(sanitizeContext({ token: 'abc', password: 'p', session: 's', safe: 'valor', count: 3, flag: true, bad: Number.NaN })).toEqual({
      safe: 'valor', count: 3, flag: true,
    });
    expect(sanitizeContext({ token: 'abc' })).toBeUndefined();
  });

  it('las exportaciones JSON/CSV no exponen secretos ni texto de consulta privado', () => {
    const { service } = tempMetricsFile();
    service.recordApi(apiSample({ operation: 'search' }));
    service.recordError({
      module: 'auth', operation: 'login', level: 'ERROR', message: 'Bearer topsecret-token rechazado',
      context: { token: 'secret-token-value', cookie: 'session=secret-cookie', safeCode: 'E-1' },
    });
    service.recordUx({ category: 'search', name: 'searchStories', durationMs: 20, extra: { languageId: 5, resultCount: 2 } });

    const json = service.exportJson();
    const csv = service.exportCsv();
    for (const blob of [json, csv]) {
      expect(blob).not.toContain('topsecret-token');
      expect(blob).not.toContain('secret-token-value');
      expect(blob).not.toContain('secret-cookie');
      expect(blob).not.toContain('session=secret-cookie');
    }
    const parsed = JSON.parse(json);
    expect(parsed.sanitized).toBe(true);
    expect(parsed.remoteTelemetryEnabled).toBe(false);
    expect(parsed.overview.totals.apiRequests).toBe(1);
    expect(csv.split('\n')[0]).toBe('type,timestamp,operation,status,durationMs,bytes,outcome,level,errorType,message');
    expect(csv).toContain('auth/login');
    expect(csv).toContain('error,');
    expect(csv).toContain('api,');
    expect(csv).toContain('ux,');
  });
});

describe('persistencia, retención, rotación y reset', () => {
  it('persiste y acumula sesiones al recargar', () => {
    const { file, service } = tempMetricsFile();
    service.recordApi(apiSample());
    service.recordError({ module: 'api', operation: 'search', level: 'ERROR', message: 'persistente' });
    flushAndStop(service);
    expect(fs.existsSync(file)).toBe(true);

    const reloaded = new MetricsService({ filePath: file });
    expect(reloaded.getOverview().period.sessionsRecorded).toBe(2);
    expect(reloaded.getOverview().totals.apiRequests).toBe(1);
    expect(reloaded.getErrors()).toHaveLength(1);
    flushAndStop(reloaded);
  });

  it('recorta muestras y errores según los límites configurados', () => {
    const { service, file } = tempMetricsFile();
    service.configure({ maxSamples: 10, maxErrors: 10 });
    for (let i = 0; i < 15; i++) service.recordApi(apiSample({ durationMs: i + 1 }));
    for (let i = 0; i < 15; i++) service.recordError({ module: 'm', operation: `op${i}`, level: 'ERROR', message: `e${i}` });
    expect(service.getOverview().totals.apiRequests).toBe(10);
    expect(service.getErrors()).toHaveLength(10);
    flushAndStop(service);
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).apiSamples).toHaveLength(10);
  });

  it('aplica retención por antigüedad al cargar', () => {
    const { file, service } = tempMetricsFile();
    service.recordApi(apiSample());
    flushAndStop(service);
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    state.apiSamples[0].finishedAt = old;
    state.apiSamples[0].startedAt = old;
    fs.writeFileSync(file, JSON.stringify(state), 'utf8');
    const reloaded = new MetricsService({ filePath: file, config: { retentionDays: 1 } });
    expect(reloaded.getOverview().totals.apiRequests).toBe(0);
    flushAndStop(reloaded);
  });

  it('rota archivos que superan el tamaño máximo sin bloquear', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattpad-metrics-rotate-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'metrics.json');
    fs.writeFileSync(file, 'x'.repeat(2 * 1024 * 1024 + 100), 'utf8');
    const service = new MetricsService({ filePath: file });
    expect(service.getOverview().totals.apiRequests).toBe(0);
    const backups = fs.readdirSync(dir).filter((name) => name.startsWith('metrics-') && name.endsWith('.bak'));
    expect(backups.length).toBeGreaterThanOrEqual(1);
    flushAndStop(service);
  });

  it('reset elimina solo métricas y preserva archivos de usuario vecinos', () => {
    const { dir, service } = tempMetricsFile();
    const userFile = path.join(dir, 'session-and-manuscripts.json');
    fs.writeFileSync(userFile, '{"keep":true}', 'utf8');
    service.recordApi(apiSample());
    service.recordError({ module: 'm', operation: 'o', message: 'x' });
    service.reset();
    expect(service.getOverview().totals.apiRequests).toBe(0);
    expect(service.getErrors()).toHaveLength(0);
    expect(service.getOverview().period.sessionsRecorded).toBe(0);
    expect(fs.readFileSync(userFile, 'utf8')).toBe('{"keep":true}');
    expect(fs.existsSync(path.join(dir, 'metrics.json'))).toBe(true);
  });
});
