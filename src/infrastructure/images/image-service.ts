import { ImageBox, ImageVisual, ImageVisualText } from '../../shared/types/image.types';
import { getTerminalGraphics, supportsNativeImagePipeline, TerminalGraphicsInfo } from '../../platform/terminal/graphics/terminal-capabilities';
import { ImageDiskCache } from './image-cache';
import { ImageFetchResult, ImageFetcher } from './image-fetcher';
import { preparePng, prepareRgba } from './image-decoder';
import { encodeIterm2, encodeKitty, encodeSixel, renderUnicodeBlock } from './image-encoders';
import { CELL_HEIGHT_PX, CELL_WIDTH_PX } from './image-geometry';

/**
 * Servicio de imágenes de la interfaz.
 *
 * `get()` es síncrono y nunca bloquea: devuelve la imagen ya preparada o un
 * marcador de "cargando", mientras la descarga HD y la conversión ocurren en
 * segundo plano. Usa `fetchBest()` para obtener la mayor resolución real que
 * sirve el CDN de Wattpad y registra sus dimensiones reales (nunca inventa 4K).
 */

interface MemoryEntry {
  visual: ImageVisual;
  cachedAt: number;
}

interface PendingJob {
  promise: Promise<void>;
  callbacks: Set<() => void>;
}

const MEMORY_LIMIT = 96;
const memory = new Map<string, MemoryEntry>();
const pending = new Map<string, PendingJob>();
const failed = new Map<string, { message: string; at: number; path?: string }>();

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

function memoryKey(url: string, protocol: string, box: ImageBox): string {
  return `${protocol}|${box.columns}x${box.rows}|${url}`;
}

function storeMemory(key: string, visual: ImageVisual): void {
  memory.delete(key);
  memory.set(key, { visual, cachedAt: Date.now() });
  if (memory.size > MEMORY_LIMIT) {
    const oldest = memory.keys().next();
    if (!oldest.done) memory.delete(oldest.value);
  }
}

async function readSourceDimensions(bytes: Uint8Array): Promise<{ width?: number; height?: number }> {
  if (!supportsNativeImagePipeline()) return {};
  try {
    const ImageCtor = (globalThis as any).Bun.Image;
    const meta = await new ImageCtor(bytes, { maxPixels: 16_000_000, autoOrient: true }).metadata();
    return {
      width: Number.isFinite(meta?.width) ? Number(meta.width) : undefined,
      height: Number.isFinite(meta?.height) ? Number(meta.height) : undefined,
    };
  } catch {
    return {};
  }
}

export interface ImageGetOptions {
  onReady?: () => void;
  /** Texto mostrado si la imagen no puede prepararse. */
  label?: string;
}

export class ImageService {
  public static getGraphicsInfo(): TerminalGraphicsInfo {
    return getTerminalGraphics();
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

    if (protocol === 'none') {
      return textVisual(
        'error',
        safeBox,
        graphics.reason || 'Este terminal no admite imágenes integradas.',
      );
    }

    const key = memoryKey(url, protocol, safeBox);
    const cached = memory.get(key);
    if (cached) {
      memory.delete(key);
      memory.set(key, cached);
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

    const job: PendingJob = {
      callbacks,
      promise: Promise.resolve(),
    };
    job.promise = (async () => {
      try {
        const visual = await this.prepare(url, safeBox, protocol);
        storeMemory(key, visual);
        failed.delete(key);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'No se pudo preparar la imagen.';
        failed.set(key, { message, at: Date.now() });
        storeMemory(key, textVisual('error', safeBox, message));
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
   */
  public static unsubscribe(callback: () => void): void {
    for (const job of pending.values()) {
      job.callbacks.delete(callback);
    }
  }

  private static async prepare(url: string, box: ImageBox, protocol: 'sixel' | 'kitty' | 'iterm2' | 'unicode'): Promise<ImageVisual> {
    const isGraphics = protocol !== 'unicode';
    const pixelsWide = isGraphics ? box.columns * CELL_WIDTH_PX : box.columns;
    const pixelsHigh = isGraphics ? box.rows * CELL_HEIGHT_PX : box.rows * 2;
    const targetPixels = Math.min(2048, Math.max(512, pixelsWide));
    const fetched = await this.fetchWithRetry(url, targetPixels);

    if (!fetched.ok) {
      return textVisual('error', box, fetched.error);
    }

    const sourceDims = fetched.width && fetched.height
      ? { width: fetched.width, height: fetched.height }
      : await readSourceDimensions(fetched.bytes);

    if (!isGraphics) {
      const rgba = await prepareRgba(fetched.bytes, pixelsWide, pixelsHigh);
      const lines = renderUnicodeBlock(rgba, box.columns, box.rows);
      return {
        kind: 'unicode',
        lines,
        sourcePath: fetched.path,
        resolvedUrl: fetched.sourceUrl,
        sourceWidth: sourceDims.width,
        sourceHeight: sourceDims.height,
        fromCache: fetched.fromCache,
      };
    }

    const prepared = await preparePng(fetched.bytes, pixelsWide, pixelsHigh);
    const widthCells = Math.max(1, Math.ceil(prepared.width / CELL_WIDTH_PX));
    const heightCells = Math.max(1, Math.ceil(prepared.height / CELL_HEIGHT_PX));

    if (protocol === 'sixel') {
      const rgba = await prepareRgba(prepared.png, pixelsWide, pixelsHigh);
      return {
        kind: 'graphics',
        protocol,
        payload: encodeSixel(rgba),
        widthCells,
        heightCells,
        sourcePath: fetched.path,
        resolvedUrl: fetched.sourceUrl,
        sourceWidth: sourceDims.width,
        sourceHeight: sourceDims.height,
        renderedWidth: rgba.width,
        renderedHeight: rgba.height,
        fromCache: fetched.fromCache,
      };
    }

    return {
      kind: 'graphics',
      protocol,
      payload: protocol === 'kitty'
        ? encodeKitty(prepared.png, widthCells, heightCells)
        : encodeIterm2(prepared.png, widthCells, heightCells),
      widthCells,
      heightCells,
      sourcePath: fetched.path,
      resolvedUrl: fetched.sourceUrl,
      sourceWidth: sourceDims.width,
      sourceHeight: sourceDims.height,
      renderedWidth: prepared.width,
      renderedHeight: prepared.height,
      fromCache: fetched.fromCache,
    };
  }

  private static async fetchWithRetry(url: string, targetPixels: number): Promise<ImageFetchResult> {
    const first = await ImageFetcher.fetchBest(url, { targetPixels });
    if (first.ok) return first;
    if (!/No se pudo descargar|tiempo de espera/.test(first.error)) return first;
    return ImageFetcher.fetchBest(url, { targetPixels });
  }

  /** Descarga (o recupera de caché) el archivo en su máxima resolución real para el visor del sistema. */
  public static async ensureLocalFile(url: string, targetPixels = 1024): Promise<{ ok: true; path: string; width?: number; height?: number } | { ok: false; error: string }> {
    try {
      const result = await ImageFetcher.fetchBest(url, { targetPixels, cache: new ImageDiskCache() });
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
      return;
    }
    for (const key of [...memory.keys()]) if (key.includes(`|${url}`)) memory.delete(key);
    for (const key of [...failed.keys()]) if (key.includes(`|${url}`)) failed.delete(key);
  }

  public static getCacheStats(): { entries: number; bytes: number; root: string } {
    return new ImageDiskCache().stats();
  }

  /** Solo para pruebas. */
  public static resetForTests(): void {
    memory.clear();
    pending.clear();
    failed.clear();
  }
}
