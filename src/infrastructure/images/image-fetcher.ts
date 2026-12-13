import { ImageDiskCache } from './image-cache';
import { imageUrlHost, isWattpadImageUrl, normalizeImageUrl } from './image-source';
import { env } from '../../shared/config/env.config';

/**
 * Descarga de portadas y avatares de Wattpad con límites estrictos.
 *
 * - Solo acepta URLs HTTPS del dominio de Wattpad.
 * - Limita el tamaño transferido y el tiempo de espera.
 * - Valida el tipo declarado y los bytes mágicos antes de usar la imagen.
 * - Reutiliza la caché local para no descargar dos veces la misma portada.
 */

export const DEFAULT_MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const DEFAULT_IMAGE_TIMEOUT_MS = 10_000;

export interface ImageFetchOptions {
  targetPixels?: number;
  maxBytes?: number;
  timeoutMs?: number;
  cacheTtlMs?: number;
  cache?: ImageDiskCache;
  fetchImpl?: typeof fetch;
  now?: () => number;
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
}

export interface ImageFetchFailure {
  ok: false;
  error: string;
}

export type ImageFetchResult = ImageFetchSuccess | ImageFetchFailure;

export class ImageFetcher {
  public static async fetch(url: string, options: ImageFetchOptions = {}): Promise<ImageFetchResult> {
    const normalized = normalizeImageUrl(url, options.targetPixels ?? 512);
    if (!normalized) return { ok: false, error: 'La URL de la imagen no pertenece a Wattpad o no es una imagen válida.' };

    const cache = options.cache ?? new ImageDiskCache();
    const now = options.now ?? Date.now;
    const cached = cache.read(normalized, options.cacheTtlMs);
    if (cached) {
      return { ok: true, bytes: cached.bytes, contentType: cached.contentType, sourceUrl: cached.sourceUrl, fetchedAt: cached.fetchedAt, path: cached.path, fromCache: true, stale: false };
    }

    const fetchImpl = options.fetchImpl ?? fetch;
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_IMAGE_BYTES;
    const timeoutMs = options.timeoutMs ?? DEFAULT_IMAGE_TIMEOUT_MS;

    try {
      const response = await fetchImpl(normalized, {
        headers: { Accept: 'image/*', 'User-Agent': env.WATTPAD_USER_AGENT },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        const stale = cache.readStale(normalized);
        if (stale) return { ok: true, bytes: stale.bytes, contentType: stale.contentType, sourceUrl: stale.sourceUrl, fetchedAt: stale.fetchedAt, path: stale.path, fromCache: true, stale: true };
        return { ok: false, error: `Wattpad respondió HTTP ${response.status} al solicitar la imagen.` };
      }

      // Si Wattpad redirige fuera de su dominio, se rechaza para no usar fuentes ajenas.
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
      return { ok: true, bytes, contentType: detected, sourceUrl: normalized, fetchedAt: stored.fetchedAt, path: stored.path, fromCache: false, stale: false };
    } catch (error) {
      const stale = cache.readStale(normalized);
      if (stale) return { ok: true, bytes: stale.bytes, contentType: stale.contentType, sourceUrl: stale.sourceUrl, fetchedAt: stale.fetchedAt, path: stale.path, fromCache: true, stale: true };
      const message = error instanceof Error && error.name === 'TimeoutError'
        ? 'La descarga de la imagen excedió el tiempo de espera.'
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
