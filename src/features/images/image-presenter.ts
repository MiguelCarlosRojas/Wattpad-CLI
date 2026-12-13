import { ImageBox, ImagePlacement } from '../../shared/types/image.types';
import { ImageService, ImageGetOptions } from '../../infrastructure/images/image-service';

export type PresentedImageStatus = 'graphics' | 'unicode' | 'pending' | 'error' | 'empty';

export interface PresentedImageBlock {
  lines: string[];
  placement?: Omit<ImagePlacement, 'row' | 'column'>;
  status: PresentedImageStatus;
  message?: string;
  sourcePath?: string;
}

/**
 * Prepara un bloque de imagen de altura y anchura fijas para poder incrustarlo
 * en una vista de texto sin que el diseño salte mientras se descarga.
 */
export function presentImage(
  url: string | undefined,
  box: ImageBox,
  options: ImageGetOptions = {},
): PresentedImageBlock {
  const width = Math.max(1, box.columns);
  const height = Math.max(1, box.rows);
  const blank = Array.from({ length: height }, () => ' '.repeat(width));

  if (!url) {
    return { lines: blank, status: 'empty', message: 'Sin portada asociada.' };
  }

  const visual = ImageService.get(url, { columns: width, rows: height }, options);

  if (visual.kind === 'graphics') {
    return {
      lines: blank,
      placement: {
        protocol: visual.protocol,
        payload: visual.payload,
        widthCells: Math.min(width, visual.widthCells),
        heightCells: Math.min(height, visual.heightCells),
      },
      status: 'graphics',
      sourcePath: visual.sourcePath,
      message: visual.fromCache ? 'Imagen desde caché local' : 'Imagen descargada de Wattpad',
    };
  }

  if (visual.kind === 'unicode') {
    const lines = visual.lines.slice(0, height);
    while (lines.length < height) lines.push(' '.repeat(width));
    return { lines, status: 'unicode', sourcePath: visual.sourcePath, message: visual.fromCache ? 'Imagen desde caché local' : 'Imagen descargada de Wattpad' };
  }

  return {
    lines: blank,
    status: visual.kind,
    message: visual.message,
    sourcePath: visual.sourcePath,
  };
}
