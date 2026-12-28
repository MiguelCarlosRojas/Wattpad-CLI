import { RgbaImage } from '../../shared/types/image.types';
import { decodePng, encodePng, pngDimensions } from './png-codec';
import { downsampleRgba, fitInside } from './image-geometry';
import { supportsNativeImagePipeline } from '../../platform/terminal/graphics/terminal-capabilities';
import { sniffImageType } from './image-fetcher';

/**
 * Decodificación con Bun.Image (fuera del hilo de JavaScript) y respaldo PNG
 * propio. Si el runtime no permite decodificar, se informa con un error claro
 * para que la interfaz ofrezca abrir la imagen con el visor del sistema.
 */

const MAX_PIXELS = 16_000_000;

export type ResampleAlgorithm = 'lanczos3' | 'box-average';
export type DecoderName = 'Bun.Image' | 'png-codec';

export interface PreparedPng {
  png: Uint8Array;
  width: number;
  height: number;
  algorithm: ResampleAlgorithm;
  decoder: DecoderName;
  format?: string;
}

export interface ImageMetadataProbe {
  width?: number;
  height?: number;
  format?: string;
  decoder: DecoderName;
}

export class ImageDecoderUnavailableError extends Error {
  constructor(message = 'Este runtime de Bun no puede decodificar imágenes.') {
    super(message);
    this.name = 'ImageDecoderUnavailableError';
  }
}

function hasPngSignature(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
}

/** Decodifica con el códec PNG propio o explica que hace falta el visor externo. */
function decodeWithoutNativePipeline(bytes: Uint8Array): RgbaImage {
  if (!hasPngSignature(bytes)) {
    throw new ImageDecoderUnavailableError(
      'Este runtime de Bun no puede decodificar JPEG/WebP; abre la imagen con el visor del sistema.',
    );
  }
  return decodePng(bytes);
}

function formatFromContentType(contentType: string | undefined, bytes: Uint8Array): string | undefined {
  const normalized = (contentType || sniffImageType(bytes) || '').toLowerCase();
  if (normalized.includes('png')) return 'PNG';
  if (normalized.includes('jpeg') || normalized.includes('jpg')) return 'JPEG';
  if (normalized.includes('webp')) return 'WebP';
  if (normalized.includes('gif')) return 'GIF';
  return undefined;
}

/** Lee dimensiones y formato reales sin inventar datos si el decodificador no está. */
export async function probeImageMetadata(bytes: Uint8Array, contentType?: string): Promise<ImageMetadataProbe> {
  const fallbackFormat = formatFromContentType(contentType, bytes);
  if (supportsNativeImagePipeline()) {
    try {
      const ImageCtor = (globalThis as any).Bun.Image;
      const meta = await new ImageCtor(bytes, { maxPixels: MAX_PIXELS, autoOrient: true }).metadata();
      const rawFormat = typeof meta?.format === 'string' ? meta.format : undefined;
      return {
        width: Number.isFinite(meta?.width) ? Number(meta.width) : undefined,
        height: Number.isFinite(meta?.height) ? Number(meta.height) : undefined,
        format: fallbackFormat || (rawFormat ? rawFormat.toUpperCase() : undefined),
        decoder: 'Bun.Image',
      };
    } catch {
      // cae al códec PNG propio
    }
  }
  if (hasPngSignature(bytes)) {
    try {
      const width = pngDimensions(bytes).width;
      const height = pngDimensions(bytes).height;
      return { width, height, format: 'PNG', decoder: 'png-codec' };
    } catch {
      // se informa sin dimensiones
    }
  }
  return { format: fallbackFormat, decoder: 'png-codec' };
}

export async function preparePng(bytes: Uint8Array, boxWidthPx: number, boxHeightPx: number): Promise<PreparedPng> {
  if (supportsNativeImagePipeline()) {
    const ImageCtor = (globalThis as any).Bun.Image;
    const image = new ImageCtor(bytes, { maxPixels: MAX_PIXELS, autoOrient: true });
    const metadata = await image.metadata();
    const fit = fitInside(metadata.width, metadata.height, boxWidthPx, boxHeightPx, false);
    const resized = await image
      .resize(fit.width, fit.height, { fit: 'inside', withoutEnlargement: true, filter: 'lanczos3' })
      .png({ compressionLevel: 6 })
      .bytes();
    const png = Buffer.from(resized);
    const dimensions = pngDimensions(png);
    return {
      png,
      width: dimensions.width,
      height: dimensions.height,
      algorithm: 'lanczos3',
      decoder: 'Bun.Image',
      format: formatFromContentType(undefined, bytes),
    };
  }

  const full = decodeWithoutNativePipeline(bytes);
  const fit = fitInside(full.width, full.height, boxWidthPx, boxHeightPx, false);
  const reduced = full.width === fit.width && full.height === fit.height ? full : downsampleRgba(full, fit.width, fit.height);
  return {
    png: encodePng(reduced),
    width: reduced.width,
    height: reduced.height,
    algorithm: full.width === fit.width && full.height === fit.height ? 'box-average' : 'box-average',
    decoder: 'png-codec',
    format: 'PNG',
  };
}

export async function prepareRgba(bytes: Uint8Array, boxWidthPx: number, boxHeightPx: number): Promise<RgbaImage> {
  if (!supportsNativeImagePipeline()) {
    const full = decodeWithoutNativePipeline(bytes);
    const fit = fitInside(full.width, full.height, boxWidthPx, boxHeightPx, false);
    return full.width === fit.width && full.height === fit.height ? full : downsampleRgba(full, fit.width, fit.height);
  }

  const prepared = await preparePng(bytes, boxWidthPx, boxHeightPx);
  return decodePng(prepared.png);
}
