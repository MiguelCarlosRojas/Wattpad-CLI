/**
 * Tipos compartidos para la visualización de imágenes en la terminal.
 *
 * Las imágenes siempre provienen de URLs asociadas a historias o perfiles
 * reales devueltos por Wattpad. La CLI nunca genera portadas ficticias.
 */

export type ImageProtocol = 'sixel' | 'kitty' | 'iterm2' | 'unicode' | 'none';
export type GraphicsProtocol = 'sixel' | 'kitty' | 'iterm2';

export interface RgbaImage {
  width: number;
  height: number;
  /** Píxeles RGBA de 8 bits, en orden de filas. */
  data: Uint8Array;
}

export interface ImageBox {
  columns: number;
  rows: number;
}

/** Colocación absoluta de una imagen dentro de un fotograma de texto. */
export interface ImagePlacement {
  /** Fila 0-based del fotograma donde comienza la imagen. */
  row: number;
  /** Columna 0-based donde comienza la imagen. */
  column: number;
  protocol: GraphicsProtocol;
  /** Secuencia de escape completa que dibuja la imagen. */
  payload: string;
  widthCells: number;
  heightCells: number;
}

export interface ImageVisualGraphics {
  kind: 'graphics';
  protocol: GraphicsProtocol;
  payload: string;
  widthCells: number;
  heightCells: number;
  sourcePath?: string;
  resolvedUrl?: string;
  sourceWidth?: number;
  sourceHeight?: number;
  renderedWidth?: number;
  renderedHeight?: number;
  fromCache: boolean;
  /** Diagnóstico real del pipeline de imagen. */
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

export interface ImageVisualText {
  kind: 'unicode' | 'pending' | 'error';
  lines: string[];
  sourcePath?: string;
  resolvedUrl?: string;
  sourceWidth?: number;
  sourceHeight?: number;
  message?: string;
  fromCache?: boolean;
  renderedWidth?: number;
  renderedHeight?: number;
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

export type ImageVisual = ImageVisualGraphics | ImageVisualText;
