import { RgbaImage } from '../../shared/types/image.types';
import { decodePng, encodePng, pngDimensions } from './png-codec';
import { downsampleRgba, fitInside } from './image-geometry';
import { supportsNativeImagePipeline } from '../../platform/terminal/graphics/terminal-capabilities';

/**
 * Decodificación con Bun.Image (fuera del hilo de JavaScript) y respaldo PNG
 * propio. Si el runtime no permite decodificar, se informa con un error claro
 * para que la interfaz ofrezca abrir la imagen con el visor del sistema.
 */

const MAX_PIXELS = 16_000_000;

export interface PreparedPng {
  png: Uint8Array;
  width: number;
  height: number;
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

export async function preparePng(bytes: Uint8Array, boxWidthPx: number, boxHeightPx: number): Promise<PreparedPng> {
  if (supportsNativeImagePipeline()) {
    const ImageCtor = (globalThis as any).Bun.Image;
    const image = new ImageCtor(bytes, { maxPixels: MAX_PIXELS, autoOrient: true });
    const metadata = await image.metadata();
    const fit = fitInside(metadata.width, metadata.height, boxWidthPx, boxHeightPx);
    const resized = await image
      .resize(fit.width, fit.height, { fit: 'inside', withoutEnlargement: true })
      .png({ compressionLevel: 6 })
      .bytes();
    const png = Buffer.from(resized);
    const dimensions = pngDimensions(png);
    return { png, width: dimensions.width, height: dimensions.height };
  }

  const full = decodeWithoutNativePipeline(bytes);
  const fit = fitInside(full.width, full.height, boxWidthPx, boxHeightPx);
  const reduced = full.width === fit.width && full.height === fit.height ? full : downsampleRgba(full, fit.width, fit.height);
  return { png: encodePng(reduced), width: reduced.width, height: reduced.height };
}

export async function prepareRgba(bytes: Uint8Array, boxWidthPx: number, boxHeightPx: number): Promise<RgbaImage> {
  if (!supportsNativeImagePipeline()) {
    const full = decodeWithoutNativePipeline(bytes);
    const fit = fitInside(full.width, full.height, boxWidthPx, boxHeightPx);
    return full.width === fit.width && full.height === fit.height ? full : downsampleRgba(full, fit.width, fit.height);
  }

  const prepared = await preparePng(bytes, boxWidthPx, boxHeightPx);
  return decodePng(prepared.png);
}
