import { ImageBox, ImageVisual, ImageVisualGraphics, ImageVisualText } from '../../shared/types/image.types';
import { getTerminalGraphics, supportsNativeImagePipeline, TerminalGraphicsInfo } from '../../platform/terminal/graphics/terminal-capabilities';
import { ImageDiskCache } from './image-cache';
import { ImageFetchResult, ImageFetcher } from './image-fetcher';
import { preparePng, prepareRgba, probeImageMetadata } from './image-decoder';
import { encodeIterm2, encodeKitty, encodeSixel, renderUnicodeBlock } from './image-encoders';
import { resolveCellGeometry, renderCacheKey, type CellGeometry } from './image-geometry';
import { decodePng } from './png-codec';
import { metrics, type ImageKind } from '../observability/metrics-service';
export type { ImageKind } from '../observability/metrics-service';

/**
 * Servicio de imágenes de la interfaz.
 *
 * `get()` es síncrono y nunca bloquea: devuelve la imagen ya preparada o un
 * marcador de "cargando", mientras la descarga HD y la conversión ocurren en
 * segundo plano. Usa `fetchBest()` para obtener la mayor resolución real que
 * sirve el CDN de Wattpad y registra sus dimensiones reales (nunca inventa 4K).
 */

type ImageQuality = 'high' | 'balanced' | 'fast';

interface MemoryEntry {
  visual: ImageVisual;
  cachedAt: number;
}

interface PendingJob {
  promise: Promise<void>;
  callbacks: Set<() => void>;
  controller: AbortController;
}

const MEMORY_LIMIT = 96;
const memory = new Map<string, MemoryEntry>();
const pending = new Map<string, PendingJob>();
const failed = new Map<string, { message: string; at: number; path?: string }>();
const reportedMemoryHits = new Set<string>();
const runtime: { quality: ImageQuality; cacheTtlDays: number } = { quality: 'high', cacheTtlDays: 14 };
const qualityLabels: Record<ImageQuality, string> = { high: 'alta', balanced: 'equilibrada', fast: 'rápida' };

const FAILURE_TTL_MS = 30_000;

function spacer(box: ImageBox): string[] {
  const width = Math.max(1, box.columns);
  return Array.from({ length: Math.max(1, box.rows) }, () => ' '.repeat(width));
}

function textVisual(kind: ImageVisualText['kind'], box: ImageBox, message?: string, sourcePath?: string): ImageVisualText {
  return { kind, lines: spacer(box), message, sourcePath };
}

function clampBox(box: ImageBox): ImageBox {
  return {
    columns: Math.max(1, Math.min(140, Math.floor(box.columns))),
    rows: Math.max(1, Math.min(70, Math.floor(box.rows))),
  };
}

function storeMemory(key: string, visual: ImageVisual): void {
  memory.delete(key);
  memory.set(key, { visual, cachedAt: Date.now() });
  if (memory.size > MEMORY_LIMIT) {
    const oldest = memory.keys().next();
    if (!oldest.done) memory.delete(oldest.value);
  }
}

function cacheKey(url: string, protocol: string, box: ImageBox, geometry: CellGeometry): string {
  return renderCacheKey({
    url,
    protocol,
    columns: box.columns,
    rows: box.rows,
    cellWidthPx: geometry.width,
    cellHeightPx: geometry.height,
    quality: `${runtime.quality}:${runtime.cacheTtlDays}`,
  });
}

function limitationText(protocol: string, geometry: CellGeometry): string {
  const geometryNote = geometry.source === 'override'
    ? `geometría de celda declarada ${geometry.width}×${geometry.height} px`
    : `geometría de celda estimada ${geometry.width}×${geometry.height} px (sin declaración del terminal)`;
  if (protocol === 'sixel') return `SIXEL con paleta fija de 240 colores; ${geometryNote}; el tamaño real depende de la fuente del terminal.`;
  if (protocol === 'kitty') return `Kitty PNG sin pérdida; ${geometryNote}; el emulador puede escalar si la celda real difiere.`;
  if (protocol === 'iterm2') return `iTerm2 inline PNG con proporción preservada; ${geometryNote}.`;
  return `Fallback Unicode de media altura con color verdadero; ${geometryNote}; no es imagen nativa.`;
}

export interface ImageGetOptions {
  onReady?: () => void;
  /** Texto mostrado si la imagen no puede prepararse. */
  label?: string;
  /** Tipo real de imagen para métricas y diagnóstico. */
  kind?: ImageKind;
}

class PrepareFailure extends Error {
  public readonly cancelled: boolean;
  public readonly decodeFailed: boolean;
  public readonly fileBytes: number;
  public readonly fromCache: boolean;
  public readonly downloadMs: number;
  public readonly decodeMs: number;
  public readonly convertMs: number;
  public readonly imageFormat?: string;
  constructor(message: string, input: {
    cancelled?: boolean;
    decodeFailed?: boolean;
    fileBytes?: number;
    fromCache?: boolean;
    downloadMs?: number;
    decodeMs?: number;
    convertMs?: number;
    imageFormat?: string;
  } = {}) {
    super(message);
    this.name = 'PrepareFailure';
    this.cancelled = input.cancelled === true;
    this.decodeFailed = input.decodeFailed === true;
    this.fileBytes = input.fileBytes || 0;
    this.fromCache = input.fromCache === true;
    this.downloadMs = input.downloadMs || 0;
    this.decodeMs = input.decodeMs || 0;
    this.convertMs = input.convertMs || 0;
    this.imageFormat = input.imageFormat;
  }
}

interface PrepareSuccess {
  visual: ImageVisual;
  metricsInput: Omit<Parameters<typeof metrics.recordImage>[0], 'imageType' | 'protocol'>;
}

export class ImageService {
  public static getGraphicsInfo(): TerminalGraphicsInfo {
    return getTerminalGraphics();
  }

  /** Configura calidad de renderizado y vigencia de caché desde Preferencias. */
  public static configureRuntime(config: { quality?: ImageQuality; cacheTtlDays?: number }): void {
    const nextQuality = config.quality ?? runtime.quality;
    const nextTtl = config.cacheTtlDays ?? runtime.cacheTtlDays;
    const changed = nextQuality !== runtime.quality || nextTtl !== runtime.cacheTtlDays;
    runtime.quality = nextQuality;
    runtime.cacheTtlDays = Math.max(1, Math.min(90, Math.round(Number.isFinite(nextTtl) ? nextTtl : 14)));
    if (changed) {
      memory.clear();
      reportedMemoryHits.clear();
      failed.clear();
    }
  }

  public static getRuntimeConfig(): { quality: ImageQuality; cacheTtlDays: number } {
    return { ...runtime };
  }

  /** Clave pública de caché (incluye geometría de celda, protocolo, caja y calidad). */
  public static buildCacheKey(url: string, box: ImageBox, protocol: string, geometry: CellGeometry = resolveCellGeometry()): string {
    return cacheKey(url, protocol, clampBox(box), geometry);
  }

  /**
   * Devuelve la representación disponible en este instante. Si la imagen aún
   * no está lista, arranca la descarga HD en segundo plano y devuelve un bloque vacío.
   */
  public static get(url: string | undefined, box: ImageBox, options: ImageGetOptions = {}): ImageVisual {
    if (!url) return textVisual('error', clampBox(box), 'No hay imagen asociada.');

    const safeBox = clampBox(box);
    const graphics = getTerminalGraphics();
    const protocol = graphics.canDecodePixels ? graphics.protocol : 'none';
    const geometry = resolveCellGeometry();
    const kind: ImageKind = options.kind || 'unknown';

    if (protocol === 'none') {
      return {
        ...textVisual('error', safeBox, graphics.reason || 'Este terminal no admite imágenes integradas.'),
        limitations: graphics.reason,
      };
    }

    const key = cacheKey(url, protocol, safeBox, geometry);
    const cached = memory.get(key);
    if (cached) {
      memory.delete(key);
      memory.set(key, cached);
      if (!reportedMemoryHits.has(key)) {
        reportedMemoryHits.add(key);
        const visual = cached.visual;
        metrics.recordImage({
          imageType: kind,
          protocol,
          fromCache: true,
          ok: visual.kind !== 'error',
          downloadMs: 0,
          decodeMs: 0,
          convertMs: 0,
          renderMs: 0,
          fileBytes: 0,
          sourceWidth: visual.sourceWidth,
          sourceHeight: visual.sourceHeight,
          renderedWidth: visual.renderedWidth,
          renderedHeight: visual.renderedHeight,
          imageFormat: visual.imageFormat,
          colors: visual.colors,
          quality: visual.quality || `${runtime.quality}`,
          algorithm: visual.algorithm,
        });
      }
      return cached.visual;
    }

    const failure = failed.get(key);
    if (failure && Date.now() - failure.at < FAILURE_TTL_MS) {
      return textVisual('error', safeBox, failure.message, failure.path);
    }

    const existing = pending.get(key);
    if (existing) {
      if (options.onReady) existing.callbacks.add(options.onReady);
      return textVisual('pending', safeBox, 'Cargando imagen…');
    }

    const callbacks = new Set<() => void>();
    if (options.onReady) callbacks.add(options.onReady);
    const controller = new AbortController();

    const job: PendingJob = {
      callbacks,
      controller,
      promise: Promise.resolve(),
    };
    job.promise = (async () => {
      try {
        const prepared = await this.prepare(url, safeBox, protocol, kind, geometry, controller.signal);
        metrics.recordImage({
          ...prepared.metricsInput,
          imageType: kind,
          protocol,
        });
        storeMemory(key, prepared.visual);
        failed.delete(key);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'No se pudo preparar la imagen.';
        const failure = error instanceof PrepareFailure ? error : null;
        failed.set(key, { message, at: Date.now() });
        const errorVisual: ImageVisualText = {
          ...textVisual('error', safeBox, message),
          imageFormat: failure?.imageFormat,
          decoder: supportsNativeImagePipeline() ? 'Bun.Image' : 'png-codec',
          algorithm: supportsNativeImagePipeline() ? 'lanczos3' : 'box-average',
          cellWidthPx: geometry.width,
          cellHeightPx: geometry.height,
          cellGeometrySource: geometry.source,
          quality: qualityLabels[runtime.quality],
          limitations: limitationText(protocol, geometry),
        };
        storeMemory(key, errorVisual);
        metrics.recordImage({
          imageType: kind,
          protocol,
          fromCache: failure?.fromCache || false,
          ok: false,
          cancelled: failure?.cancelled || false,
          decodeFailed: failure?.decodeFailed || false,
          downloadMs: failure?.downloadMs || 0,
          decodeMs: failure?.decodeMs || 0,
          convertMs: failure?.convertMs || 0,
          renderMs: 0,
          fileBytes: failure?.fileBytes || 0,
          imageFormat: failure?.imageFormat,
          quality: qualityLabels[runtime.quality],
        });
        if (!failure?.cancelled) {
          metrics.recordError({
            module: 'images',
            operation: kind,
            level: 'ERROR',
            message,
            errorType: failure?.decodeFailed ? 'decode-error' : 'prepare-error',
            context: { protocol, imageFormat: failure?.imageFormat || 'unknown' },
          });
        }
      } finally {
        pending.delete(key);
        for (const callback of callbacks) {
          try { callback(); } catch { /* una vista cerrada no debe romper la carga */ }
        }
      }
    })();
    pending.set(key, job);

    return textVisual('pending', safeBox, 'Cargando imagen…');
  }

  /**
   * Desuscribe un callback de todas las descargas pendientes (al cerrar una vista).
   * Si una descarga se queda sin interesados se cancela de forma cooperativa.
   */
  public static unsubscribe(callback: () => void): void {
    for (const job of pending.values()) {
      job.callbacks.delete(callback);
      if (job.callbacks.size === 0 && !job.controller.signal.aborted) job.controller.abort();
    }
  }

  private static async prepare(
    url: string,
    box: ImageBox,
    protocol: 'sixel' | 'kitty' | 'iterm2' | 'unicode',
    kind: ImageKind,
    geometry: CellGeometry,
    signal: AbortSignal,
  ): Promise<PrepareSuccess> {
    const isGraphics = protocol !== 'unicode';
    const pixelsWide = isGraphics ? box.columns * geometry.width : box.columns;
    const pixelsHigh = isGraphics ? box.rows * geometry.height : box.rows * 2;
    const targetPixels = Math.min(2048, Math.max(512, pixelsWide));
    const downloadStarted = performance.now();
    const fetched = await this.fetchWithRetry(url, targetPixels, signal);
    const downloadMs = performance.now() - downloadStarted;

    if (!fetched.ok) {
      const cancelled = signal.aborted || /cancelada/i.test(fetched.error);
      throw new PrepareFailure(fetched.error, { cancelled, downloadMs });
    }

    let decodeMs = 0;
    let convertMs = 0;
    let renderMs = 0;
    let fileFormat: string | undefined;
    let decoderName: string = supportsNativeImagePipeline() ? 'Bun.Image' : 'png-codec';
    let algorithm: 'lanczos3' | 'box-average' = supportsNativeImagePipeline() ? 'lanczos3' : 'box-average';

    try {
      const decodeStarted = performance.now();
      const meta = await probeImageMetadata(fetched.bytes, fetched.contentType);
      fileFormat = meta.format;
      const sourceDims = fetched.width && fetched.height
        ? { width: fetched.width, height: fetched.height }
        : { width: meta.width, height: meta.height };

      if (!isGraphics) {
        const rgba = await prepareRgba(fetched.bytes, pixelsWide, pixelsHigh);
        decodeMs = performance.now() - decodeStarted;
        const renderStarted = performance.now();
        const lines = renderUnicodeBlock(rgba, box.columns, box.rows);
        renderMs = performance.now() - renderStarted;
        const visual: ImageVisualText = {
          kind: 'unicode',
          lines,
          sourcePath: fetched.path,
          resolvedUrl: fetched.sourceUrl,
          sourceWidth: sourceDims.width,
          sourceHeight: sourceDims.height,
          renderedWidth: rgba.width,
          renderedHeight: rgba.height,
          fromCache: fetched.fromCache,
          imageFormat: fileFormat,
          decoder: decoderName,
          algorithm,
          cellWidthPx: geometry.width,
          cellHeightPx: geometry.height,
          cellGeometrySource: geometry.source,
          quality: qualityLabels[runtime.quality],
          limitations: limitationText(protocol, geometry),
        };
        return {
          visual,
          metricsInput: {
            fromCache: fetched.fromCache,
            ok: true,
            downloadMs: fetched.fromCache ? 0 : downloadMs,
            decodeMs,
            convertMs,
            renderMs,
            fileBytes: fetched.bytes.length,
            sourceWidth: sourceDims.width,
            sourceHeight: sourceDims.height,
            renderedWidth: rgba.width,
            renderedHeight: rgba.height,
            imageFormat: fileFormat,
            quality: qualityLabels[runtime.quality],
            algorithm,
          },
        };
      }

      const prepared = await preparePng(fetched.bytes, pixelsWide, pixelsHigh);
      decoderName = prepared.decoder;
      algorithm = prepared.algorithm;
      decodeMs = performance.now() - decodeStarted;
      const widthCells = Math.max(1, Math.ceil(prepared.width / geometry.width));
      const heightCells = Math.max(1, Math.ceil(prepared.height / geometry.height));
      const convertStarted = performance.now();
      let payload: string;
      let renderedWidth = prepared.width;
      let renderedHeight = prepared.height;
      let colorCount: number | undefined;
      if (protocol === 'sixel') {
        const rgba = decodePng(prepared.png);
        renderedWidth = rgba.width;
        renderedHeight = rgba.height;
        const qualityOption = runtime.quality === 'high' ? 'high' : runtime.quality === 'balanced' ? 'balanced' : 'fast';
        payload = encodeSixel(rgba, { dither: runtime.quality !== 'fast', quality: qualityOption });
        colorCount = 240;
      } else if (protocol === 'kitty') {
        payload = encodeKitty(prepared.png, widthCells, heightCells);
      } else {
        payload = encodeIterm2(prepared.png, widthCells, heightCells, { preserveAspectRatio: true });
      }
      convertMs = performance.now() - convertStarted;

      const visual: ImageVisualGraphics = {
        kind: 'graphics',
        protocol,
        payload,
        widthCells,
        heightCells,
        sourcePath: fetched.path,
        resolvedUrl: fetched.sourceUrl,
        sourceWidth: sourceDims.width,
        sourceHeight: sourceDims.height,
        renderedWidth,
        renderedHeight,
        fromCache: fetched.fromCache,
        imageFormat: fileFormat,
        decoder: decoderName,
        algorithm,
        cellWidthPx: geometry.width,
        cellHeightPx: geometry.height,
        cellGeometrySource: geometry.source,
        colors: colorCount,
        quality: qualityLabels[runtime.quality],
        limitations: limitationText(protocol, geometry),
      };
      return {
        visual,
        metricsInput: {
          fromCache: fetched.fromCache,
          ok: true,
          downloadMs: fetched.fromCache ? 0 : downloadMs,
          decodeMs,
          convertMs,
          renderMs,
          fileBytes: fetched.bytes.length,
          sourceWidth: sourceDims.width,
          sourceHeight: sourceDims.height,
          renderedWidth,
          renderedHeight,
          imageFormat: fileFormat,
          colors: colorCount,
          quality: qualityLabels[runtime.quality],
          algorithm,
        },
      };
    } catch (error) {
      if (error instanceof PrepareFailure) throw error;
      const message = error instanceof Error ? error.message : 'No se pudo preparar la imagen.';
      throw new PrepareFailure(`${message} (${protocol})`, {
        decodeFailed: true,
        fileBytes: fetched.bytes.length,
        fromCache: fetched.fromCache,
        downloadMs: fetched.fromCache ? 0 : downloadMs,
        decodeMs,
        convertMs,
        imageFormat: fileFormat,
      });
    }
  }

  private static async fetchWithRetry(url: string, targetPixels: number, signal: AbortSignal): Promise<ImageFetchResult> {
    const options = {
      targetPixels,
      cacheTtlMs: runtime.cacheTtlDays * 24 * 60 * 60 * 1000,
      signal,
    };
    const first = await ImageFetcher.fetchBest(url, options);
    if (first.ok) return first;
    if (signal.aborted || !/No se pudo descargar|tiempo de espera/.test(first.error)) return first;
    return ImageFetcher.fetchBest(url, options);
  }

  /** Descarga (o recupera de caché) el archivo en su máxima resolución real para el visor del sistema. */
  public static async ensureLocalFile(url: string, targetPixels = 1024): Promise<{ ok: true; path: string; width?: number; height?: number } | { ok: false; error: string }> {
    try {
      const result = await ImageFetcher.fetchBest(url, {
        targetPixels,
        cacheTtlMs: runtime.cacheTtlDays * 24 * 60 * 60 * 1000,
        cache: new ImageDiskCache(),
      });
      if (!result.ok) return { ok: false, error: result.error };
      return { ok: true, path: result.path, width: result.width, height: result.height };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'No se pudo descargar la imagen.' };
    }
  }

  /** Descarta las representaciones en memoria de una URL para reintentar. */
  public static invalidate(url?: string): void {
    if (!url) {
      memory.clear();
      failed.clear();
      reportedMemoryHits.clear();
      return;
    }
    for (const key of [...memory.keys()]) if (key.endsWith(`|${url}`)) memory.delete(key);
    for (const key of [...failed.keys()]) if (key.endsWith(`|${url}`)) failed.delete(key);
    for (const key of [...reportedMemoryHits]) if (key.endsWith(`|${url}`)) reportedMemoryHits.delete(key);
  }

  public static getCacheStats(): { entries: number; bytes: number; root: string } {
    return new ImageDiskCache().stats();
  }

  /** Solo para pruebas. */
  public static resetForTests(): void {
    memory.clear();
    pending.clear();
    failed.clear();
    reportedMemoryHits.clear();
    runtime.quality = 'high';
    runtime.cacheTtlDays = 14;
  }
}
