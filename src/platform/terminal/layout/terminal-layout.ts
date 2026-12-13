/**
 * Adaptación del diseño a las dimensiones reales de la terminal.
 *
 * Tres presentaciones:
 * - large: navegación lateral + panel principal + vista previa.
 * - medium: navegación compacta + contenido principal.
 * - small: una sola columna, sin paneles secundarios.
 *
 * Los umbrales son deliberadamente conservadores para no cortar contenido en
 * terminales pequeñas.
 */

export type LayoutMode = 'small' | 'medium' | 'large';

export interface TerminalLayout {
  mode: LayoutMode;
  width: number;
  height: number;
  /** Ancho útil de una línea; deja un margen para no tocar el borde. */
  contentWidth: number;
  showSidebar: boolean;
  showPreview: boolean;
  sidebarWidth: number;
  previewWidth: number;
  /** Filas disponibles después del encabezado y la barra inferior. */
  bodyRows: number;
}

const LARGE_MIN_WIDTH = 108;
const LARGE_MIN_HEIGHT = 30;
const MEDIUM_MIN_WIDTH = 84;
const MEDIUM_MIN_HEIGHT = 24;

export function resolveLayout(width: number, height: number): TerminalLayout {
  const safeWidth = Math.max(40, Math.floor(Number.isFinite(width) ? width : 80));
  const safeHeight = Math.max(12, Math.floor(Number.isFinite(height) ? height : 24));
  const mode: LayoutMode =
    safeWidth >= LARGE_MIN_WIDTH && safeHeight >= LARGE_MIN_HEIGHT
      ? 'large'
      : safeWidth >= MEDIUM_MIN_WIDTH && safeHeight >= MEDIUM_MIN_HEIGHT
        ? 'medium'
        : 'small';

  const sidebarWidth = mode === 'large' ? 30 : 26;
  const previewWidth = mode === 'large' ? 36 : 0;

  return {
    mode,
    width: safeWidth,
    height: safeHeight,
    contentWidth: Math.max(24, safeWidth - 1),
    showSidebar: mode !== 'small',
    showPreview: mode === 'large',
    sidebarWidth,
    previewWidth,
    bodyRows: Math.max(6, safeHeight - 10),
  };
}

/** Ancho del área principal cuando hay barra lateral y/o vista previa. */
export function mainPanelWidth(layout: TerminalLayout, gap = 2): number {
  let width = layout.contentWidth;
  if (layout.showSidebar) width -= layout.sidebarWidth + gap;
  if (layout.showPreview) width -= layout.previewWidth + gap;
  return Math.max(30, width);
}

/** Recorta o rellena un arreglo de líneas a una altura exacta. */
export function fitLines(lines: string[], height: number): string[] {
  const rows = Math.max(1, Math.floor(height));
  const out = lines.slice(0, rows);
  while (out.length < rows) out.push('');
  return out;
}
