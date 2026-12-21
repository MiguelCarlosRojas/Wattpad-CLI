import { ImageDiskCache } from './image-cache';
import { getHighResCandidates, imageUrlHost, isWattpadImageUrl, normalizeImageUrl } from './image-source';
import { env } from '../../shared/config/env.config';

/**
 * Descarga de portadas, avatares e ilustraciones de capítulos de Wattpad con
 * límites estrictos y deduplicación de descargas simultáneas.
 *
 * - Solo acepta URLs HTTPS del dominio oficial de Wattpad.
 * - Valida redirecciones para impedir fugas a terceros.
 * - Limita el tamaño transferido y el tiempo de espera.
 * - Valida el tipo declarado y los bytes mágicos reales.
 * - Reutiliza la caché local por variante de resolución (SHA-256).
 */

export const DEFAULT_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const DEFAULT_IMAGE_TIMEOUT_MS = 12_000;

export interface ImageFetchOptions {
  targetPixels?: number;
  maxBytes?: number;
  timeoutMs?: number;
  cacheTtlMs?: number;
  cache?: ImageDiskCache;
  fetchImpl?: typeof fetch;
  now?: () => number;
  signal?: AbortSignal;
}

export interface ImageFetchSuccess {
  ok: true;
  bytes: Buffer;
  contentType: string;
  sourceUrl: string;
  fetchedAt: string;
  path: string;
  fromCache: boolean;
  stale: boolean;
  width?: number;
  height?: number;
}

export interface ImageFetchFailure {
  ok: false;
  error: string;
}

export type ImageFetchResult = ImageFetchSuccess | ImageFetchFailure;

const inFlight = new Map<string, Promise<ImageFetchResult>>();

export class ImageFetcher {
  /**
   * Descarga una URL específica (sin probar otras variantes).
   */
  public static async fetch(url: string, options: ImageFetchOptions = {}): Promise<ImageFetchResult> {
    const normalized = normalizeImageUrl(url, options.targetPixels ?? 512);
    if (!normalized) return { ok: false, error: 'La URL de la imagen no pertenece a Wattpad o no es una imagen válida.' };
    return this.fetchExact(normalized, options);
  }

  /**
   * Busca y descarga la variante de mayor resolución real disponible en
   * Wattpad (por ejemplo, portada 512×800 o avatar 512×512/256×256) y cae de
   * forma segura al enlace original si la variante superior no está disponible.
   */
  public static async fetchBest(url: string, options: ImageFetchOptions = {}): Promise<ImageFetchResult> {
    const candidates = getHighResCandidates(url);
    if (candidates.length === 0) {
      return { ok: false, error: 'La URL de la imagen no pertenece a Wattpad o no es una imagen válida.' };
    }

    const cache = options.cache ?? new ImageDiskCache();
    // 1. Si la variante de mayor resolución ya está en caché fresca, usarla de inmediato.
    for (const candidate of candidates) {
      const cached = cache.read(candidate, options.cacheTtlMs);
      if (cached) {
        return {
          ok: true,
          bytes: cached.bytes,
          contentType: cached.contentType,
          sourceUrl: cached.sourceUrl,
          fetchedAt: cached.fetchedAt,
          path: cached.path,
          fromCache: true,
          stale: false,
          width: cached.width,
          height: cached.height,
        };
      }
    }

    // 2. Probar candidatos de mayor a menor resolución.
    let lastError = 'No se pudo descargar la imagen de Wattpad.';
    for (const candidate of candidates) {
      const result = await this.fetchExact(candidate, { ...options, cache });
      if (result.ok) return result;
      lastError = result.error;
      // Si se canceló explícitamente o redirigió a un host ajeno en la URL original, abortar.
      if (options.signal?.aborted) break;
    }

    return { ok: false, error: lastError };
  }

  private static async fetchExact(normalized: string, options: ImageFetchOptions): Promise<ImageFetchResult> {
    const cache = options.cache ?? new ImageDiskCache();
    const now = options.now ?? Date.now;
    const cached = cache.read(normalized, options.cacheTtlMs, now());
    if (cached) {
      return {
        ok: true,
        bytes: cached.bytes,
        contentType: cached.contentType,
        sourceUrl: cached.sourceUrl,
        fetchedAt: cached.fetchedAt,
        path: cached.path,
        fromCache: true,
        stale: false,
        width: cached.width,
        height: cached.height,
      };
    }

    // Solo deduplicar cuando se usa el fetch y la caché por defecto (evita colisiones en pruebas).
    const dedupKey = !options.fetchImpl && !options.cache ? `${cache.getRoot()}|${normalized}` : null;
    if (dedupKey) {
      const existing = inFlight.get(dedupKey);
      if (existing) return existing;
    }

    const work = this.performNetworkFetch(normalized, cache, options, now);
    if (dedupKey) {
      inFlight.set(dedupKey, work);
      work.finally(() => inFlight.delete(dedupKey));
    }
    return work;
  }

  private static async performNetworkFetch(
    normalized: string,
    cache: ImageDiskCache,
    options: ImageFetchOptions,
    now: () => number,
  ): Promise<ImageFetchResult> {
    const fetchImpl = options.fetchImpl ?? fetch;
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_IMAGE_BYTES;
    const timeoutMs = options.timeoutMs ?? DEFAULT_IMAGE_TIMEOUT_MS;
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([timeoutSignal, options.signal]) : timeoutSignal;

    try {
      const response = await fetchImpl(normalized, {
        headers: { Accept: 'image/*', 'User-Agent': env.WATTPAD_USER_AGENT },
        redirect: 'follow',
        signal,
      });

      if (!response.ok) {
        const stale = cache.readStale(normalized);
        if (stale) {
          return {
            ok: true,
            bytes: stale.bytes,
            contentType: stale.contentType,
            sourceUrl: stale.sourceUrl,
            fetchedAt: stale.fetchedAt,
            path: stale.path,
            fromCache: true,
            stale: true,
            width: stale.width,
            height: stale.height,
          };
        }
        return { ok: false, error: `Wattpad respondió HTTP ${response.status} al solicitar la imagen.` };
      }

      // Si Wattpad redirige fuera de su dominio oficial, se rechaza.
      if (response.url && !isWattpadImageUrl(response.url)) {
        return { ok: false, error: `La imagen redirigió a un origen no autorizado (${imageUrlHost(response.url) || 'desconocido'}).` };
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase().split(';')[0]!.trim();
      if (!contentType.startsWith('image/')) {
        return { ok: false, error: 'Wattpad no devolvió una imagen válida.' };
      }

      const declaredLength = Number(response.headers.get('content-length'));
      if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        return { ok: false, error: 'La imagen excede el tamaño máximo permitido.' };
      }

      const bytes = await readBounded(response, maxBytes);
      const detected = sniffImageType(bytes);
      if (!detected) return { ok: false, error: 'Los bytes descargados no corresponden a una imagen admitida.' };

      const stored = cache.write(normalized, bytes, detected, new Date(now()));
      return {
        ok: true,
        bytes,
        contentType: detected,
        sourceUrl: normalized,
        fetchedAt: stored.fetchedAt,
        path: stored.path,
        fromCache: false,
        stale: false,
        width: stored.width,
        height: stored.height,
      };
    } catch (error) {
      const stale = cache.readStale(normalized);
      if (stale) {
        return {
          ok: true,
          bytes: stale.bytes,
          contentType: stale.contentType,
          sourceUrl: stale.sourceUrl,
          fetchedAt: stale.fetchedAt,
          path: stale.path,
          fromCache: true,
          stale: true,
          width: stale.width,
          height: stale.height,
        };
      }
      const message = error instanceof Error && error.name === 'TimeoutError'
        ? 'La descarga de la imagen excedió el tiempo de espera.'
        : error instanceof Error && error.name === 'AbortError'
          ? 'La descarga de la imagen fue cancelada.'
          : error instanceof Error && /máximo/.test(error.message)
            ? error.message
            : 'No se pudo descargar la imagen de Wattpad.';
      return { ok: false, error: message };
    }
  }
}

async function readBounded(response: Response, maxBytes: number): Promise<Buffer> {
  const body = response.body;
  if (!body) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > maxBytes) throw new Error('La imagen excede el tamaño máximo permitido.');
    return buffer;
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error('La imagen excede el tamaño máximo permitido.');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

/** Detecta el formato real por bytes mágicos; no confía en la extensión. */
export function sniffImageType(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif';
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  return null;
}
