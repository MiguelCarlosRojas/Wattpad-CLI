import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { FileManager } from '../filesystem/file-manager';
import { isDeveloperBuild } from '../../shared/config/build-flavor';

/**
 * Sistema centralizado de observabilidad, métricas y registro de errores
 * (100% local por defecto, sin telemetría remota automática).
 *
 * Distingue explícitamente las métricas observables desde el cliente (latencia
 * HTTP, códigos, descargas, disponibilidad percibida) de la carga interna de
 * servidores de terceros, que nunca se inventa.
 */

export type LogLevel = 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR' | 'FATAL';

export type ImageKind = 'cover' | 'avatar' | 'background' | 'chapter' | 'unknown';

export interface ApiMetricSample {
  id: string;
  operation: string;
  category: string;
  method: string;
  status?: number;
  durationMs: number;
  startedAt: string;
  finishedAt: string;
  outcome: 'ok' | 'http-error' | 'timeout' | 'network-error' | 'invalid-response' | 'rate-limited' | 'cancelled';
  bytes: number;
  attempts: number;
  retries: number;
}

export interface ImageMetricSample {
  id: string;
  imageType: ImageKind;
  protocol: string;
  fromCache: boolean;
  ok: boolean;
  cancelled?: boolean;
  decodeFailed?: boolean;
  redownloaded?: boolean;
  downloadMs: number;
  decodeMs: number;
  convertMs: number;
  renderMs: number;
  fileBytes: number;
  sourceWidth?: number;
  sourceHeight?: number;
  renderedWidth?: number;
  renderedHeight?: number;
  imageFormat?: string;
  colors?: number;
  quality?: string;
  algorithm?: string;
  timestamp: string;
}

export interface UxMetricSample {
  id: string;
  category: 'navigation' | 'search' | 'story-detail' | 'chapter' | 'part' | 'control' | 'render';
  name: string;
  durationMs: number;
  timestamp: string;
  extra?: Record<string, string | number | boolean>;
}

export interface ErrorRecord {
  id: string;
  fingerprint: string;
  timestamp: string;
  module: string;
  operation: string;
  level: LogLevel;
  message: string;
  code?: string | number;
  errorType: string;
  context?: Record<string, string | number | boolean>;
}

export interface GroupedError {
  fingerprint: string;
  module: string;
  operation: string;
  level: LogLevel;
  errorType: string;
  code?: string | number;
  message: string;
  count: number;
  firstSeen: string;
  lastSeen: string;
  samples: ErrorRecord[];
}

export interface LatencyStats {
  count: number;
  avgMs: number;
  medianMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  minMs: number;
  maxMs: number;
}

export interface TerminalSnapshot {
  terminalName: string;
  platform: string;
  columns: number;
  rows: number;
  trueColor: boolean;
  protocol: string;
  mouseEnabled: boolean;
  altBufferActive: boolean;
  resizeEvents: number;
  renderErrors: number;
  ansiErrors: number;
  staleRendersDiscarded: number;
}

export interface MetricsConfig {
  enabled: boolean;
  logLevel: LogLevel;
  retentionDays: number;
  maxSamples: number;
  maxErrors: number;
  remoteTelemetryEnabled: false;
}

interface PersistedMetricsState {
  version: number;
  sessionsCount: number;
  lastStartedAt: string;
  apiSamples: ApiMetricSample[];
  imageSamples: ImageMetricSample[];
  uxSamples: UxMetricSample[];
  errors: ErrorRecord[];
  counters: {
    scrollEvents: number;
    scrollFailures: number;
    navigationEvents: number;
    navigationErrors: number;
    resizeEvents: number;
    renderErrors: number;
    ansiErrors: number;
    staleRendersDiscarded: number;
    cancelledOperations: number;
    warnings: number;
    retries: number;
  };
}

export interface ErrorFilter {
  module?: string;
  level?: LogLevel;
  type?: string;
  operation?: string;
  sinceIso?: string;
  untilIso?: string;
}

const SENSITIVE_KEY_PATTERN = /(token|cookie|password|passwd|secret|auth|authorization|session|bearer|api[-_]?key|credential|email|body|content|manuscript|message)/i;
const SAFE_METRIC_KEY_PATTERN = /(ms|bytes|count|size|total|width|height|pct|percent|length|duration|latency|offset|limit|index|rows|columns|rate)$/i;
const SENSITIVE_VALUE_PATTERN = /(Bearer\s+[A-Za-z0-9._-]+|token\s+[A-Za-z0-9._-]+|sessionid=[^;\s]+|cookie:[^\n]+)/gi;

export function isSensitiveKey(key: string): boolean {
  // Claves de solo métrica como `sessionMs`, `contentBytes` o `bodyRows` no
  // contienen datos privados: son números controlados por la aplicación.
  if (SAFE_METRIC_KEY_PATTERN.test(key)) return false;
  return SENSITIVE_KEY_PATTERN.test(key);
}

const STATE_VERSION = 1;
const DEFAULT_MAX_SAMPLES = 500;
const DEFAULT_MAX_ERRORS = 300;
const DEFAULT_RETENTION_DAYS = 14;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const LEVEL_WEIGHT: Record<LogLevel, number> = { DEBUG: 0, INFO: 1, WARNING: 2, ERROR: 3, FATAL: 4 };

export function sanitizeText(value: string): string {
  return value
    .replace(SENSITIVE_VALUE_PATTERN, '[REDACTED]')
    .replace(/([?&](?:token|cookie|auth|key|password|secret)=)[^&\s]+/gi, '$1[REDACTED]')
    .slice(0, 500);
}

export function sanitizeContext(input?: Record<string, unknown>): Record<string, string | number | boolean> | undefined {
  if (!input) return undefined;
  const out: Record<string, string | number | boolean> = {};
  for (const [key, raw] of Object.entries(input)) {
    if (isSensitiveKey(key)) continue;
    if (typeof raw === 'string') out[key] = sanitizeText(raw);
    else if (typeof raw === 'number' && Number.isFinite(raw)) out[key] = raw;
    else if (typeof raw === 'boolean') out[key] = raw;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function computeLatencyStats(durations: number[]): LatencyStats {
  if (durations.length === 0) {
    return { count: 0, avgMs: 0, medianMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, minMs: 0, maxMs: 0 };
  }
  const sorted = durations.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (sorted.length === 0) {
    return { count: 0, avgMs: 0, medianMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, minMs: 0, maxMs: 0 };
  }
  const percentile = (p: number): number => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return round2(sorted[idx]!);
  };
  const sum = sorted.reduce((acc, val) => acc + val, 0);
  const p50 = percentile(50);
  return {
    count: sorted.length,
    avgMs: round2(sum / sorted.length),
    medianMs: p50,
    p50Ms: p50,
    p95Ms: percentile(95),
    p99Ms: percentile(99),
    minMs: round2(sorted[0]!),
    maxMs: round2(sorted[sorted.length - 1]!),
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function emptyCounters(): PersistedMetricsState['counters'] {
  return {
    scrollEvents: 0,
    scrollFailures: 0,
    navigationEvents: 0,
    navigationErrors: 0,
    resizeEvents: 0,
    renderErrors: 0,
    ansiErrors: 0,
    staleRendersDiscarded: 0,
    cancelledOperations: 0,
    warnings: 0,
    retries: 0,
  };
}

function emptyState(startedAt: string): PersistedMetricsState {
  return {
    version: STATE_VERSION,
    sessionsCount: 1,
    lastStartedAt: startedAt,
    apiSamples: [],
    imageSamples: [],
    uxSamples: [],
    errors: [],
    counters: emptyCounters(),
  };
}

function defaultMetricsPath(): string {
  return path.join(FileManager.getDevMetricsDir(), 'metrics.json');
}

const MAX_SESSION_FILES = 20;

export class MetricsService {
  private readonly explicitFilePath: string | null;
  private filePath: string;
  private readonly developerOnly: boolean;
  private readonly loadFromDiskOption: boolean;
  private initialized: boolean;
  private readonly sessionId: string;
  private readonly sessionStartedAt: string;
  private readonly sessionStartPerf: number;
  private readonly startCpu: NodeJS.CpuUsage | null;
  private config: MetricsConfig;
  private state: PersistedMetricsState;
  private sessionRequests = 0;
  private sessionErrors = 0;
  private sessionOperations = 0;
  private sessionApiDurations: number[] = [];
  private sessionApiOutcomes: ApiMetricSample['outcome'][] = [];
  private sessionImages = { requested: 0, cacheHits: 0, failed: 0, bytesDownloaded: 0 };
  private connectionStatus = 'desconocido';
  private cacheSizeBytes = 0;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private terminalSnapshot: TerminalSnapshot = {
    terminalName: 'desconocido',
    platform: `${process.platform} ${process.arch}`,
    columns: process.stdout?.columns || 80,
    rows: process.stdout?.rows || 24,
    trueColor: false,
    protocol: 'unknown',
    mouseEnabled: false,
    altBufferActive: false,
    resizeEvents: 0,
    renderErrors: 0,
    ansiErrors: 0,
    staleRendersDiscarded: 0,
  };

  constructor(options: { filePath?: string; config?: Partial<MetricsConfig>; loadFromDisk?: boolean; developerOnly?: boolean } = {}) {
    this.explicitFilePath = options.filePath ?? null;
    this.filePath = options.filePath || defaultMetricsPath();
    this.developerOnly = options.developerOnly === true;
    this.loadFromDiskOption = options.loadFromDisk !== false;
    this.sessionId = crypto.randomUUID().slice(0, 8);
    this.sessionStartedAt = new Date().toISOString();
    this.sessionStartPerf = performance.now();
    this.startCpu = typeof process.cpuUsage === 'function' ? process.cpuUsage() : null;
    this.config = {
      enabled: !this.developerOnly || isDeveloperBuild(),
      logLevel: 'WARNING',
      retentionDays: DEFAULT_RETENTION_DAYS,
      maxSamples: DEFAULT_MAX_SAMPLES,
      maxErrors: DEFAULT_MAX_ERRORS,
      remoteTelemetryEnabled: false,
      ...options.config,
    };
    this.state = emptyState(this.sessionStartedAt);
    this.initialized = false;

    if (!this.developerOnly) {
      this.initializeNow();
    }
  }

  private initializeNow(): void {
    if (this.initialized) return;
    if (!this.explicitFilePath) {
      this.filePath = defaultMetricsPath();
    }
    this.state = this.loadFromDiskOption ? this.load() : emptyState(this.sessionStartedAt);
    this.state.sessionsCount += this.loadFromDiskOption ? 1 : 0;
    this.state.lastStartedAt = this.sessionStartedAt;
    this.config.enabled = true;
    this.initialized = true;
    this.prune();
  }

  /**
   * En modalidad `release` el singleton de métricas permanece inactivo:
   * no se inicializa, no lee disco, no crea carpetas `dev/` ni inicia timers.
   */
  public isInitialized(): boolean {
    return this.initialized;
  }

  public isActive(): boolean {
    if (this.developerOnly && !isDeveloperBuild()) return false;
    return this.config.enabled;
  }

  private ensureReady(): boolean {
    if (this.developerOnly && !isDeveloperBuild()) return false;
    if (!this.initialized) this.initializeNow();
    return this.config.enabled;
  }

  private load(): PersistedMetricsState {
    try {
      if (!fs.existsSync(this.filePath)) return emptyState(this.sessionStartedAt);
      const stat = fs.statSync(this.filePath);
      if (stat.size > MAX_FILE_BYTES) {
        this.rotateFile();
        return emptyState(this.sessionStartedAt);
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<PersistedMetricsState>;
      if (!raw || raw.version !== STATE_VERSION) return emptyState(this.sessionStartedAt);
      return {
        version: STATE_VERSION,
        sessionsCount: Number.isFinite(raw.sessionsCount) ? Number(raw.sessionsCount) : 0,
        lastStartedAt: typeof raw.lastStartedAt === 'string' ? raw.lastStartedAt : this.sessionStartedAt,
        apiSamples: Array.isArray(raw.apiSamples) ? raw.apiSamples : [],
        imageSamples: Array.isArray(raw.imageSamples) ? raw.imageSamples : [],
        uxSamples: Array.isArray(raw.uxSamples) ? raw.uxSamples : [],
        errors: Array.isArray(raw.errors) ? raw.errors : [],
        counters: { ...emptyCounters(), ...(raw.counters || {}) },
      };
    } catch {
      return emptyState(this.sessionStartedAt);
    }
  }

  private rotateFile(): void {
    try {
      const dir = path.dirname(this.filePath);
      const rotated = path.join(dir, `metrics-${Date.now()}.json.bak`);
      if (fs.existsSync(this.filePath)) fs.renameSync(this.filePath, rotated);
      // Conservar como máximo 2 copias rotadas para limitar almacenamiento.
      const backups = fs.readdirSync(dir)
        .filter((f) => f.startsWith('metrics-') && f.endsWith('.bak'))
        .sort()
        .reverse();
      for (const old of backups.slice(2)) {
        try { fs.unlinkSync(path.join(dir, old)); } catch {}
      }
    } catch {}
  }

  private prune(): void {
    const cutoffMs = Date.now() - Math.max(1, this.config.retentionDays) * 24 * 60 * 60 * 1000;
    const isFresh = (iso: string): boolean => {
      const ts = Date.parse(iso);
      return Number.isFinite(ts) && ts >= cutoffMs;
    };
    this.state.apiSamples = this.state.apiSamples.filter((s) => isFresh(s.finishedAt)).slice(-this.config.maxSamples);
    this.state.imageSamples = this.state.imageSamples.filter((s) => isFresh(s.timestamp)).slice(-this.config.maxSamples);
    this.state.uxSamples = this.state.uxSamples.filter((s) => isFresh(s.timestamp)).slice(-this.config.maxSamples);
    this.state.errors = this.state.errors.filter((e) => isFresh(e.timestamp)).slice(-this.config.maxErrors);
  }

  private scheduleFlush(): void {
    if (!this.ensureReady() || this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flushSync();
    }, 500);
    if (typeof this.flushTimer.unref === 'function') this.flushTimer.unref();
  }

  public getErrorsFilePath(): string {
    return path.join(path.dirname(this.filePath), 'errors.json');
  }

  public getSessionsDir(): string {
    return path.join(path.dirname(this.filePath), 'sessions');
  }

  public flushSync(): void {
    if (!this.ensureReady()) return;
    try {
      this.prune();
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      const payload = JSON.stringify(this.state);
      if (payload.length > MAX_FILE_BYTES) {
        this.rotateFile();
        this.state.apiSamples = this.state.apiSamples.slice(-Math.floor(this.config.maxSamples / 2));
        this.state.imageSamples = this.state.imageSamples.slice(-Math.floor(this.config.maxSamples / 2));
        this.state.uxSamples = this.state.uxSamples.slice(-Math.floor(this.config.maxSamples / 2));
        this.state.errors = this.state.errors.slice(-Math.floor(this.config.maxErrors / 2));
      }
      const temp = `${this.filePath}.tmp`;
      fs.writeFileSync(temp, JSON.stringify(this.state, null, 2), 'utf8');
      fs.renameSync(temp, this.filePath);

      // Archivo separado de errores sanitizados para revisión del desarrollador.
      const errorsPath = this.getErrorsFilePath();
      const errorsTemp = `${errorsPath}.tmp`;
      fs.writeFileSync(errorsTemp, JSON.stringify({
        version: STATE_VERSION,
        updatedAt: new Date().toISOString(),
        sanitized: true,
        errors: this.state.errors,
      }, null, 2), 'utf8');
      fs.renameSync(errorsTemp, errorsPath);

      // Resumen de la sesión actual dentro de dev/metrics/sessions/.
      const sessionsDir = this.getSessionsDir();
      fs.mkdirSync(sessionsDir, { recursive: true });
      const sessionStamp = this.sessionStartedAt.replace(/[:.]/g, '-');
      const sessionFile = path.join(sessionsDir, `session-${sessionStamp}-${this.sessionId}.json`);
      const sessionTemp = `${sessionFile}.tmp`;
      fs.writeFileSync(sessionTemp, JSON.stringify({
        sessionId: this.sessionId,
        startedAt: this.sessionStartedAt,
        updatedAt: new Date().toISOString(),
        uptimeMs: Math.max(0, Math.round(performance.now() - this.sessionStartPerf)),
        requests: this.sessionRequests,
        errors: this.sessionErrors,
        operations: this.sessionOperations,
        images: { ...this.sessionImages },
        apiLatency: computeLatencyStats(this.sessionApiDurations),
      }, null, 2), 'utf8');
      fs.renameSync(sessionTemp, sessionFile);

      const sessionFiles = fs.readdirSync(sessionsDir)
        .filter((f) => f.startsWith('session-') && f.endsWith('.json'))
        .sort()
        .reverse();
      for (const old of sessionFiles.slice(MAX_SESSION_FILES)) {
        try { fs.unlinkSync(path.join(sessionsDir, old)); } catch {}
      }
    } catch {
      // Un fallo de E/S en métricas nunca debe interrumpir la aplicación.
    }
  }

  public configure(next: Partial<Omit<MetricsConfig, 'remoteTelemetryEnabled'>>): void {
    if (this.developerOnly && !isDeveloperBuild()) return;
    if (!this.initialized) this.initializeNow();
    this.config = {
      ...this.config,
      ...next,
      retentionDays: Math.max(1, Math.min(365, Math.floor(next.retentionDays ?? this.config.retentionDays))),
      maxSamples: Math.max(10, Math.min(100_000, Math.floor(next.maxSamples ?? this.config.maxSamples))),
      maxErrors: Math.max(10, Math.min(100_000, Math.floor(next.maxErrors ?? this.config.maxErrors))),
      remoteTelemetryEnabled: false, // La telemetría remota permanece desactivada por defecto.
    };
  }

  public getConfig(): MetricsConfig {
    return { ...this.config };
  }

  public getFilePath(): string {
    if (this.developerOnly && !this.explicitFilePath) {
      return defaultMetricsPath();
    }
    return this.filePath;
  }

  public setConnectionStatus(status: string): void {
    if (this.developerOnly && !isDeveloperBuild()) return;
    this.connectionStatus = status;
  }

  public setCacheSizeBytes(bytes: number): void {
    if (this.developerOnly && !isDeveloperBuild()) return;
    if (Number.isFinite(bytes) && bytes >= 0) this.cacheSizeBytes = bytes;
  }

  public updateTerminalSnapshot(partial: Partial<TerminalSnapshot>): void {
    if (this.developerOnly && !isDeveloperBuild()) return;
    this.terminalSnapshot = {
      ...this.terminalSnapshot,
      ...partial,
      resizeEvents: this.state.counters.resizeEvents,
      renderErrors: this.state.counters.renderErrors,
      ansiErrors: this.state.counters.ansiErrors,
      staleRendersDiscarded: this.state.counters.staleRendersDiscarded,
    };
  }

  public recordApi(sample: Omit<ApiMetricSample, 'id'>): void {
    if (!this.ensureReady()) return;
    this.sessionRequests += 1;
    this.sessionOperations += 1;
    this.sessionApiDurations.push(Math.max(0, sample.durationMs));
    if (this.sessionApiDurations.length > 10_000) this.sessionApiDurations = this.sessionApiDurations.slice(-10_000);
    this.sessionApiOutcomes.push(sample.outcome);
    if (sample.retries > 0) this.state.counters.retries += sample.retries;
    if (sample.outcome === 'cancelled') this.state.counters.cancelledOperations += 1;
    if (sample.outcome !== 'ok' && sample.outcome !== 'cancelled') this.sessionErrors += 1;

    this.state.apiSamples.push({
      ...sample,
      id: crypto.randomUUID(),
      operation: sanitizeText(sample.operation),
      category: sanitizeText(sample.category),
      durationMs: round2(Math.max(0, sample.durationMs)),
      bytes: Math.max(0, Math.floor(sample.bytes || 0)),
    });
    if (this.state.apiSamples.length > this.config.maxSamples) {
      this.state.apiSamples = this.state.apiSamples.slice(-this.config.maxSamples);
    }
    this.scheduleFlush();
  }

  public recordImage(sample: Omit<ImageMetricSample, 'id' | 'timestamp'>): void {
    if (!this.ensureReady()) return;
    this.sessionOperations += 1;
    this.sessionImages.requested += 1;
    if (sample.fromCache && sample.ok) this.sessionImages.cacheHits += 1;
    if (!sample.fromCache && sample.ok) this.sessionImages.bytesDownloaded += Math.max(0, sample.fileBytes || 0);
    if (sample.cancelled) this.state.counters.cancelledOperations += 1;
    if (!sample.ok && !sample.cancelled) {
      this.sessionErrors += 1;
      this.sessionImages.failed += 1;
    }

    this.state.imageSamples.push({
      ...sample,
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      downloadMs: round2(Math.max(0, sample.downloadMs)),
      decodeMs: round2(Math.max(0, sample.decodeMs)),
      convertMs: round2(Math.max(0, sample.convertMs)),
      renderMs: round2(Math.max(0, sample.renderMs)),
      fileBytes: Math.max(0, Math.floor(sample.fileBytes || 0)),
    });
    if (this.state.imageSamples.length > this.config.maxSamples) {
      this.state.imageSamples = this.state.imageSamples.slice(-this.config.maxSamples);
    }
    this.scheduleFlush();
  }

  public recordUx(sample: Omit<UxMetricSample, 'id' | 'timestamp'>): void {
    if (!this.ensureReady()) return;
    this.sessionOperations += 1;
    this.state.uxSamples.push({
      ...sample,
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      name: sanitizeText(sample.name),
      durationMs: round2(Math.max(0, sample.durationMs)),
      extra: sanitizeContext(sample.extra),
    });
    if (this.state.uxSamples.length > this.config.maxSamples) {
      this.state.uxSamples = this.state.uxSamples.slice(-this.config.maxSamples);
    }
    this.scheduleFlush();
  }

  public recordCounter(key: keyof PersistedMetricsState['counters'], delta = 1): void {
    if (!this.ensureReady()) return;
    this.state.counters[key] += delta;
    if (key === 'resizeEvents' || key === 'renderErrors' || key === 'ansiErrors' || key === 'staleRendersDiscarded') {
      this.terminalSnapshot[key] = this.state.counters[key];
    }
    this.scheduleFlush();
  }

  public recordError(input: {
    module: string;
    operation: string;
    level?: LogLevel;
    message: string;
    code?: string | number;
    errorType?: string;
    context?: Record<string, unknown>;
  }): ErrorRecord | null {
    const level: LogLevel = input.level || 'ERROR';
    if (!this.ensureReady()) return null;
    if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[this.config.logLevel]) return null;

    const moduleName = sanitizeText(input.module);
    const operation = sanitizeText(input.operation);
    const errorType = sanitizeText(input.errorType || 'Error');
    const code = input.code;
    const message = sanitizeText(input.message);
    const fingerprint = `${moduleName}:${operation}:${errorType}:${code ?? 'none'}`;

    const record: ErrorRecord = {
      id: `ERR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      fingerprint,
      timestamp: new Date().toISOString(),
      module: moduleName,
      operation,
      level,
      message,
      code,
      errorType,
      context: sanitizeContext(input.context),
    };

    if (level === 'WARNING') this.state.counters.warnings += 1;
    if (level === 'ERROR' || level === 'FATAL') this.sessionErrors += 1;

    this.state.errors.push(record);
    if (this.state.errors.length > this.config.maxErrors) {
      this.state.errors = this.state.errors.slice(-this.config.maxErrors);
    }
    this.scheduleFlush();
    return record;
  }

  public getErrors(filter: ErrorFilter = {}): ErrorRecord[] {
    return this.state.errors
      .filter((e) => {
        if (filter.module && e.module.toLowerCase() !== filter.module.toLowerCase()) return false;
        if (filter.level && e.level !== filter.level) return false;
        if (filter.type && e.errorType.toLowerCase() !== filter.type.toLowerCase()) return false;
        if (filter.operation && e.operation.toLowerCase() !== filter.operation.toLowerCase()) return false;
        if (filter.sinceIso && Date.parse(e.timestamp) < Date.parse(filter.sinceIso)) return false;
        if (filter.untilIso && Date.parse(e.timestamp) > Date.parse(filter.untilIso)) return false;
        return true;
      })
      .slice()
      .reverse();
  }

  public getGroupedErrors(filter: ErrorFilter = {}): GroupedError[] {
    const groups = new Map<string, GroupedError>();
    for (const record of this.getErrors(filter)) {
      const existing = groups.get(record.fingerprint);
      if (!existing) {
        groups.set(record.fingerprint, {
          fingerprint: record.fingerprint,
          module: record.module,
          operation: record.operation,
          level: record.level,
          errorType: record.errorType,
          code: record.code,
          message: record.message,
          count: 1,
          firstSeen: record.timestamp,
          lastSeen: record.timestamp,
          samples: [record],
        });
      } else {
        existing.count += 1;
        if (record.timestamp < existing.firstSeen) existing.firstSeen = record.timestamp;
        if (record.timestamp > existing.lastSeen) existing.lastSeen = record.timestamp;
        if (existing.samples.length < 5) existing.samples.push(record);
      }
    }
    return [...groups.values()].sort((a, b) => b.count - a.count || b.lastSeen.localeCompare(a.lastSeen));
  }

  public getApiStatsByOperation(): Record<string, LatencyStats & { errors: number; bytes: number; retries: number; rateLimited: number; timeouts: number }> {
    const buckets = new Map<string, ApiMetricSample[]>();
    for (const sample of this.state.apiSamples) {
      const list = buckets.get(sample.operation) || [];
      list.push(sample);
      buckets.set(sample.operation, list);
    }
    const result: Record<string, LatencyStats & { errors: number; bytes: number; retries: number; rateLimited: number; timeouts: number }> = {};
    for (const [op, list] of buckets.entries()) {
      result[op] = {
        ...computeLatencyStats(list.map((s) => s.durationMs)),
        errors: list.filter((s) => s.outcome !== 'ok' && s.outcome !== 'cancelled').length,
        bytes: list.reduce((sum, s) => sum + s.bytes, 0),
        retries: list.reduce((sum, s) => sum + s.retries, 0),
        rateLimited: list.filter((s) => s.outcome === 'rate-limited').length,
        timeouts: list.filter((s) => s.outcome === 'timeout').length,
      };
    }
    return result;
  }

  public getOutcomeBreakdown() {
    const outcomes: Record<ApiMetricSample['outcome'], number> = {
      ok: 0, 'http-error': 0, timeout: 0, 'network-error': 0, 'invalid-response': 0, 'rate-limited': 0, cancelled: 0,
    };
    for (const sample of this.state.apiSamples) outcomes[sample.outcome] += 1;
    return {
      outcomes,
      connectionErrors: outcomes['network-error'] + outcomes.timeout,
      invalidResponses: outcomes['invalid-response'],
      rateLimited: outcomes['rate-limited'],
      httpErrors: outcomes['http-error'],
      cancelled: outcomes.cancelled,
      session: {
        ok: this.sessionApiOutcomes.filter((o) => o === 'ok').length,
        errors: this.sessionApiOutcomes.filter((o) => o !== 'ok' && o !== 'cancelled').length,
        cancelled: this.sessionApiOutcomes.filter((o) => o === 'cancelled').length,
        latency: computeLatencyStats(this.sessionApiDurations),
      },
    };
  }

  public getSlowestOperations(limit = 5): Array<{ operation: string; avgMs: number; p95Ms: number; count: number }> {
    return Object.entries(this.getApiStatsByOperation())
      .map(([operation, s]) => ({ operation, avgMs: s.avgMs, p95Ms: s.p95Ms, count: s.count }))
      .sort((a, b) => b.p95Ms - a.p95Ms || b.avgMs - a.avgMs)
      .slice(0, limit);
  }

  public getImageSummary() {
    const all = this.state.imageSamples;
    const total = all.length;
    const cacheHits = all.filter((s) => s.fromCache && s.ok).length;
    const downloaded = all.filter((s) => !s.fromCache && s.ok).length;
    const failed = all.filter((s) => !s.ok && !s.cancelled).length;
    const cancelled = all.filter((s) => s.cancelled).length;
    const decodeFailed = all.filter((s) => s.decodeFailed).length;
    const redownloaded = all.filter((s) => s.redownloaded).length;
    const bytes = all.reduce((sum, s) => sum + (s.fromCache ? 0 : s.fileBytes), 0);

    return {
      requested: total,
      downloaded,
      cacheHits,
      failed,
      cancelled,
      decodeFailed,
      redownloaded,
      cacheHitRatePct: total > 0 ? round2((cacheHits / total) * 100) : 0,
      bytesDownloaded: bytes,
      downloadLatency: computeLatencyStats(all.filter((s) => !s.fromCache && s.downloadMs > 0).map((s) => s.downloadMs)),
      decodeLatency: computeLatencyStats(all.filter((s) => s.decodeMs > 0).map((s) => s.decodeMs)),
      convertLatency: computeLatencyStats(all.filter((s) => s.convertMs > 0).map((s) => s.convertMs)),
      renderLatency: computeLatencyStats(all.filter((s) => s.renderMs > 0).map((s) => s.renderMs)),
      protocols: countBy(all.map((s) => s.protocol)),
      types: countBy(all.map((s) => s.imageType)),
    };
  }

  public getUxSummary() {
    const byCategory = (cat: UxMetricSample['category']) =>
      computeLatencyStats(this.state.uxSamples.filter((s) => s.category === cat).map((s) => s.durationMs));
    return {
      navigation: byCategory('navigation'),
      search: byCategory('search'),
      storyDetail: byCategory('story-detail'),
      chapter: byCategory('chapter'),
      part: byCategory('part'),
      render: byCategory('render'),
      control: byCategory('control'),
      counters: { ...this.state.counters },
    };
  }

  public getOverview() {
    const uptimeMs = Math.round(performance.now() - this.sessionStartPerf);
    const mem = process.memoryUsage();
    let cpuUserMs: number | null = null;
    let cpuSystemMs: number | null = null;
    if (this.startCpu && typeof process.cpuUsage === 'function') {
      const diff = process.cpuUsage(this.startCpu);
      cpuUserMs = round2(diff.user / 1000);
      cpuSystemMs = round2(diff.system / 1000);
    }

    const totalApi = this.state.apiSamples.length;
    const failedApi = this.state.apiSamples.filter((s) => s.outcome !== 'ok' && s.outcome !== 'cancelled').length;
    const errorRatePct = totalApi > 0 ? round2((failedApi / totalApi) * 100) : 0;
    const apiLatency = computeLatencyStats(this.state.apiSamples.map((s) => s.durationMs));
    const apiBytes = this.state.apiSamples.reduce((sum, s) => sum + s.bytes, 0);
    const images = this.getImageSummary();
    const ux = this.getUxSummary();

    const appState: 'estable' | 'degradado' | 'con errores' =
      errorRatePct >= 20 ? 'con errores' : errorRatePct >= 5 ? 'degradado' : 'estable';

    return {
      period: {
        sessionStartedAt: this.sessionStartedAt,
        uptimeMs,
        sessionsRecorded: this.state.sessionsCount,
      },
      session: {
        requests: this.sessionRequests,
        errors: this.sessionErrors,
        operations: this.sessionOperations,
        apiLatency: computeLatencyStats(this.sessionApiDurations),
        images: { ...this.sessionImages, cacheHitRatePct: this.sessionImages.requested > 0 ? round2((this.sessionImages.cacheHits / this.sessionImages.requested) * 100) : 0 },
      },
      totals: {
        apiRequests: totalApi,
        apiErrors: failedApi,
        errorRatePct,
        warnings: this.state.counters.warnings,
        cancelled: this.state.counters.cancelledOperations,
        retries: this.state.counters.retries,
        rateLimited: this.state.apiSamples.filter((s) => s.outcome === 'rate-limited').length,
        timeouts: this.state.apiSamples.filter((s) => s.outcome === 'timeout').length,
        connectionErrors: this.state.apiSamples.filter((s) => s.outcome === 'network-error' || s.outcome === 'timeout').length,
        invalidResponses: this.state.apiSamples.filter((s) => s.outcome === 'invalid-response').length,
        downloads: images.downloaded,
        bytesDownloaded: apiBytes + images.bytesDownloaded,
        recordedErrors: this.state.errors.length,
      },
      failures: this.getOutcomeBreakdown(),
      performance: {
        api: apiLatency,
        render: ux.render,
        imagesDownload: images.downloadLatency,
        navigation: ux.navigation,
      },
      resources: {
        rssBytes: mem.rss,
        heapUsedBytes: mem.heapUsed,
        heapTotalBytes: mem.heapTotal,
        cpuUserMs,
        cpuSystemMs,
        cacheSizeBytes: this.cacheSizeBytes,
      },
      status: {
        app: appState,
        connection: this.connectionStatus,
        cache: this.cacheSizeBytes >= 0 ? 'operativa' : 'no disponible',
      },
      serverObservability: {
        wattpadInternalMetrics: 'unavailable' as const,
        note: 'Desde el cliente solo se miden latencia HTTP, códigos, descargas y disponibilidad percibida; no se inventa CPU/RAM de Wattpad.',
      },
      images,
      ux,
      terminal: { ...this.terminalSnapshot },
      slowestOperations: this.getSlowestOperations(5),
    };
  }

  public exportJson(): string {
    return JSON.stringify({
      exportedAt: new Date().toISOString(),
      sanitized: true,
      remoteTelemetryEnabled: false,
      overview: this.getOverview(),
      apiByOperation: this.getApiStatsByOperation(),
      groupedErrors: this.getGroupedErrors(),
    }, null, 2);
  }

  public exportCsv(): string {
    const header = 'type,timestamp,operation,status,durationMs,bytes,outcome,level,errorType,message';
    const apiRows = this.state.apiSamples.map((s) =>
      ['api', s.finishedAt, csvEscape(s.operation), s.status ?? '', s.durationMs, s.bytes, s.outcome, '', '', ''].join(','),
    );
    const imgRows = this.state.imageSamples.map((s) =>
      ['image', s.timestamp, csvEscape(`${s.imageType}:${s.protocol}`), s.ok ? 'ok' : 'error', s.downloadMs + s.decodeMs + s.convertMs, s.fileBytes, s.fromCache ? 'cache' : 'network', '', '', ''].join(','),
    );
    const uxRows = this.state.uxSamples.map((s) =>
      ['ux', s.timestamp, csvEscape(`${s.category}:${s.name}`), '', s.durationMs, 0, 'ok', '', '', ''].join(','),
    );
    const errorRows = this.state.errors.map((e) =>
      ['error', e.timestamp, csvEscape(`${e.module}/${e.operation}`), e.code ?? '', 0, 0, e.level, e.level, csvEscape(e.errorType), csvEscape(e.message)].join(','),
    );
    return [header, ...apiRows, ...imgRows, ...uxRows, ...errorRows].join('\n');
  }

  public exportDiagnosticToFile(format: 'json' | 'csv' = 'json'): string {
    if (this.developerOnly && !isDeveloperBuild()) {
      throw new Error('La exportación de diagnósticos no está disponible en compilaciones release.');
    }
    const dir = path.join(path.dirname(this.getFilePath()), 'exports');
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outPath = path.join(dir, `wattpad-metrics-${stamp}.${format}`);
    const content = format === 'csv' ? this.exportCsv() : this.exportJson();
    fs.writeFileSync(outPath, content, 'utf8');
    return outPath;
  }

  /** Elimina únicamente métricas y errores de desarrollo. Nunca toca sesión, configuración ni manuscritos. */
  public reset(): void {
    if (this.developerOnly && !isDeveloperBuild()) return;
    this.state = emptyState(this.sessionStartedAt);
    this.state.sessionsCount = 0;
    this.sessionRequests = 0;
    this.sessionErrors = 0;
    this.sessionOperations = 0;
    this.sessionApiDurations = [];
    this.sessionApiOutcomes = [];
    this.sessionImages = { requested: 0, cacheHits: 0, failed: 0, bytesDownloaded: 0 };
    try {
      if (fs.existsSync(this.filePath)) fs.unlinkSync(this.filePath);
      const errorsPath = this.getErrorsFilePath();
      if (fs.existsSync(errorsPath)) fs.unlinkSync(errorsPath);
      const sessionsDir = this.getSessionsDir();
      if (fs.existsSync(sessionsDir)) {
        for (const file of fs.readdirSync(sessionsDir)) {
          if (file.startsWith('session-') && file.endsWith('.json')) {
            try { fs.unlinkSync(path.join(sessionsDir, file)); } catch {}
          }
        }
      }
    } catch {}
    this.flushSync();
  }
}

function csvEscape(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function countBy(items: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) counts[item] = (counts[item] || 0) + 1;
  return counts;
}

export const metrics = new MetricsService({ developerOnly: true });
