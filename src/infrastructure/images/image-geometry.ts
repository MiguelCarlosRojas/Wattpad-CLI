import { RgbaImage } from '../../shared/types/image.types';

/** Tamaño aproximado en píxeles de una celda de terminal (8×16). */
export const CELL_WIDTH_PX = 8;
export const CELL_HEIGHT_PX = 16;

export interface PixelSize {
  width: number;
  height: number;
}

/**
 * Calcula el tamaño que cabe dentro de una caja conservando la proporción.
 * Por defecto no amplía imágenes para no inventar detalle.
 */
export function fitInside(
  sourceWidth: number,
  sourceHeight: number,
  boxWidth: number,
  boxHeight: number,
  allowUpscale = false,
): PixelSize {
  if (sourceWidth < 1 || sourceHeight < 1) return { width: 1, height: 1 };
  const scale = Math.min(boxWidth / sourceWidth, boxHeight / sourceHeight, allowUpscale ? Infinity : 1);
  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
  };
}

/**
 * Reduce una imagen RGBA promediando cada región de origen. El promedio
 * pondera por alfa para evitar halos oscuros en imágenes con transparencia.
 */
export function downsampleRgba(source: RgbaImage, targetWidth: number, targetHeight: number): RgbaImage {
  const width = Math.max(1, targetWidth);
  const height = Math.max(1, targetHeight);
  const out = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    const y0 = Math.floor((y * source.height) / height);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * source.height) / height));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * source.width) / width);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * source.width) / width));

      let r = 0, g = 0, b = 0, a = 0, weights = 0;
      for (let sy = y0; sy < y1 && sy < source.height; sy++) {
        for (let sx = x0; sx < x1 && sx < source.width; sx++) {
          const p = (sy * source.width + sx) * 4;
          const alpha = source.data[p + 3]! / 255;
          const weight = alpha > 0 ? alpha : 1; // una zona totalmente transparente sigue aportando tamaño
          r += source.data[p]! * weight;
          g += source.data[p + 1]! * weight;
          b += source.data[p + 2]! * weight;
          a += source.data[p + 3]!;
          weights += weight;
        }
      }

      const index = (y * width + x) * 4;
      out[index] = Math.round(r / Math.max(1, weights));
      out[index + 1] = Math.round(g / Math.max(1, weights));
      out[index + 2] = Math.round(b / Math.max(1, weights));
      out[index + 3] = Math.round(a / Math.max(1, (x1 - x0) * (y1 - y0)));
    }
  }

  return { width, height, data: out };
}
