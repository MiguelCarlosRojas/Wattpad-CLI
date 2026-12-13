import { truncate, visibleLength } from './ansi';

/**
 * Compone dos bloques de texto en columnas. El bloque izquierdo mantiene su
 * anchura exacta para que las imágenes colocadas en esa zona sigan alineadas.
 */
export function composeSideBySide(left: string[], leftWidth: number, right: string[], gap = 2): string[] {
  const height = Math.max(left.length, right.length);
  const lines: string[] = [];
  for (let i = 0; i < height; i++) {
    const leftLine = left[i] ?? '';
    const padding = ' '.repeat(Math.max(0, leftWidth - visibleLength(leftLine)));
    const rightLine = right[i] ?? '';
    lines.push(`${leftLine}${padding}${' '.repeat(gap)}${rightLine}`.replace(/\s+$/, ''));
  }
  return lines;
}

/** Rellena a la derecha con espacios visibles (sin recortar contenido ANSI). */
export function padVisible(text: string, width: number): string {
  const current = visibleLength(text);
  return current >= width ? text : text + ' '.repeat(width - current);
}

/** Une dos textos en la misma línea, alineando el derecho al borde. */
export function joinSides(left: string, right: string, width: number, gap = 2): string {
  const rightLength = visibleLength(right);
  const available = Math.max(1, width - rightLength - gap);
  const leftText = truncate(left, available);
  const padding = Math.max(1, width - visibleLength(leftText) - rightLength);
  return `${leftText}${' '.repeat(padding)}${right}`;
}

/** Centra texto visible dentro de un ancho, sin romper secuencias ANSI. */
export function centerVisible(text: string, width: number): string {
  const textLength = visibleLength(text);
  if (textLength >= width) return truncate(text, width);
  const left = Math.floor((width - textLength) / 2);
  return `${' '.repeat(left)}${text}${' '.repeat(width - textLength - left)}`;
}

/** Abrevia una ruta larga conservando el final, que es lo informativo. */
export function shortenPath(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  const parts = value.replace(/\\/g, '/').split('/').filter(Boolean);
  let result = '';
  for (let i = parts.length - 1; i >= 0; i--) {
    const candidate = `…/${parts.slice(i).join('/')}`;
    if (candidate.length > maxLength) break;
    result = candidate;
  }
  return result || `…${value.slice(-(maxLength - 1))}`;
}

