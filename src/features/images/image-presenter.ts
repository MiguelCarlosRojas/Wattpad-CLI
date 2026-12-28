import { ImageBox, ImagePlacement } from '../../shared/types/image.types';
import { ImageService, ImageGetOptions } from '../../infrastructure/images/image-service';

export type PresentedImageStatus = 'graphics' | 'unicode' | 'pending' | 'error' | 'empty';

export interface PresentedImageBlock {
  lines: string[];
  placement?: Omit<ImagePlacement, 'row' | 'column'>;
  status: PresentedImageStatus;
  message?: string;
  sourcePath?: string;
  resolvedUrl?: string;
  sourceWidth?: number;
  sourceHeight?: number;
  renderedWidth?: number;
  renderedHeight?: number;
  fromCache?: boolean;
  imageFormat?: string;
  decoder?: string;
  algorithm?: string;
  cellWidthPx?: number;
  cellHeightPx?: number;
  cellGeometrySource?: string;
  colors?: number;
  quality?: string;
  limitations?: string;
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
    return { lines: blank, status: 'empty', message: 'Sin imagen asociada.' };
  }

  const visual = ImageService.get(url, { columns: width, rows: height }, options);

  if (visual.kind === 'graphics') {
    const resLabel = visual.sourceWidth && visual.sourceHeight
      ? ` (${visual.sourceWidth}×${visual.sourceHeight} px)`
      : '';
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
      resolvedUrl: visual.resolvedUrl,
      sourceWidth: visual.sourceWidth,
      sourceHeight: visual.sourceHeight,
      renderedWidth: visual.renderedWidth,
      renderedHeight: visual.renderedHeight,
      fromCache: visual.fromCache,
      imageFormat: visual.imageFormat,
      decoder: visual.decoder,
      algorithm: visual.algorithm,
      cellWidthPx: visual.cellWidthPx,
      cellHeightPx: visual.cellHeightPx,
      cellGeometrySource: visual.cellGeometrySource,
      colors: visual.colors,
      quality: visual.quality,
      limitations: visual.limitations,
      message: `${visual.fromCache ? 'Desde caché local' : 'Descargada de Wattpad'}${resLabel}`,
    };
  }

  if (visual.kind === 'unicode') {
    const lines = visual.lines.slice(0, height);
    while (lines.length < height) lines.push(' '.repeat(width));
    const resLabel = visual.sourceWidth && visual.sourceHeight
      ? ` (${visual.sourceWidth}×${visual.sourceHeight} px)`
      : '';
    return {
      lines,
      status: 'unicode',
      sourcePath: visual.sourcePath,
      resolvedUrl: visual.resolvedUrl,
      sourceWidth: visual.sourceWidth,
      sourceHeight: visual.sourceHeight,
      renderedWidth: visual.renderedWidth,
      renderedHeight: visual.renderedHeight,
      fromCache: visual.fromCache,
      imageFormat: visual.imageFormat,
      decoder: visual.decoder,
      algorithm: visual.algorithm,
      cellWidthPx: visual.cellWidthPx,
      cellHeightPx: visual.cellHeightPx,
      cellGeometrySource: visual.cellGeometrySource,
      quality: visual.quality,
      limitations: visual.limitations,
      message: `Fallback Unicode (bloques de media altura, no imagen nativa) · ${visual.fromCache ? 'desde caché local' : 'descargada de Wattpad'}${resLabel}`,
    };
  }

  return {
    lines: blank,
    status: visual.kind,
    message: visual.message,
    sourcePath: visual.sourcePath,
    resolvedUrl: visual.resolvedUrl,
    sourceWidth: visual.sourceWidth,
    sourceHeight: visual.sourceHeight,
    imageFormat: visual.imageFormat,
    decoder: visual.decoder,
    algorithm: visual.algorithm,
    cellWidthPx: visual.cellWidthPx,
    cellHeightPx: visual.cellHeightPx,
    cellGeometrySource: visual.cellGeometrySource,
    colors: visual.colors,
    quality: visual.quality,
    limitations: visual.limitations,
  };
}
