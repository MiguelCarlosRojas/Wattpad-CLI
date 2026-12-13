import { ImageBox, ImageVisual, ImageVisualText } from '../../shared/types/image.types';
import { getTerminalGraphics, TerminalGraphicsInfo } from '../../platform/terminal/graphics/terminal-capabilities';
import { ImageDiskCache } from './image-cache';
import { ImageFetchResult, ImageFetcher } from './image-fetcher';
import { preparePng, prepareRgba } from './image-decoder';
import { encodeIterm2, encodeKitty, encodeSixel, renderUnicodeBlock } from './image-encoders';
import { CELL_HEIGHT_PX, CELL_WIDTH_PX } from './image-geometry';

/**
 * Servicio de imágenes de la interfaz.
 *
 * `get()` es síncrono y nunca bloquea: devuelve la imagen ya preparada o un
 * marcador de "cargando", mientras la descarga y la conversión ocurren en
 * segundo plano. Al terminar se invoca `onReady` para que la vista se vuelva a
 * dibujar. La caché en memoria evita recomprimir en cada fotograma y la caché
 * en disco evita volver a descargar la misma portada.
 */

interface MemoryEntry {
  visual: ImageVisual;
  cachedAt: number;
}

interface PendingJob {
  promise: Promise<void>;
  callbacks: Set<() => void>;
}

const MEMORY_LIMIT = 64;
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
    columns: Math.max(1, Math.min(120, Math.floor(box.columns))),
    rows: Math.max(1, Math.min(60, Math.floor(box.rows))),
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
   * no está lista, arranca la descarga y devuelve un bloque vacío.
   */
  public static get(url: string | undefined, box: ImageBox, options: ImageGetOptions = {}): ImageVisual {
    if (!url) return textVisual('error', clampBox(box), 'Esta historia no tiene portada asociada.');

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
        const message = error instanceof Error ? error.message : 'No se pudo preparar la portada.';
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

  private static async prepare(url: string, box: ImageBox, protocol: 'sixel' | 'kitty' | 'iterm2' | 'unicode'): Promise<ImageVisual> {
    const isGraphics = protocol !== 'unicode';
    const pixelsWide = isGraphics ? box.columns * CELL_WIDTH_PX : box.columns;
    const pixelsHigh = isGraphics ? box.rows * CELL_HEIGHT_PX : box.rows * 2;
    const targetPixels = Math.min(1024, Math.max(256, pixelsWide));
    const fetched = await this.fetchWithRetry(url, targetPixels);

    if (!fetched.ok) {
      return textVisual('error', box, fetched.error);
    }

    if (!isGraphics) {
      const rgba = await prepareRgba(fetched.bytes, pixelsWide, pixelsHigh);
      const lines = renderUnicodeBlock(rgba, box.columns, box.rows);
      return { kind: 'unicode', lines, sourcePath: fetched.path, fromCache: fetched.fromCache };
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
      fromCache: fetched.fromCache,
    };
  }

  private static async fetchWithRetry(url: string, targetPixels: number): Promise<ImageFetchResult> {
    // El fetcher ya reutiliza la caché. Solo se reintenta un fallo de red
    // transitorio; una URL rechazada o un HTTP 404 no mejora al repetirse.
    const first = await ImageFetcher.fetch(url, { targetPixels });
    if (first.ok) return first;
    if (!/No se pudo descargar|tiempo de espera/.test(first.error)) return first;
    return ImageFetcher.fetch(url, { targetPixels });
  }

  /** Descarga (o recupera de caché) el archivo original para el visor del sistema. */
  public static async ensureLocalFile(url: string, targetPixels = 512): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
    try {
      const result = await ImageFetcher.fetch(url, { targetPixels, cache: new ImageDiskCache() });
      if (!result.ok) return { ok: false, error: result.error };
      return { ok: true, path: result.path };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'No se pudo descargar la portada.' };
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
