import { ImagePlacement } from '../../../shared/types/image.types';
import { TerminalAdapter } from '../terminal-adapter';
import { visibleLength, truncate } from '../../../shared/utils/ansi';
import { kittyDeleteAll } from '../../../infrastructure/images/image-encoders';

export interface TerminalDimensions {
  columns: number;
  rows: number;
}

export interface ScreenLayout {
  width: number;
  height: number;
  contentStartRow: number;
  contentStartColumn: number;
  footerRow: number;
}

function payloadHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

/**
 * Renderizador centralizado de terminal ANSI con prevención de superposición,
 * borrado estricto de residuos por línea (\x1b[K) y dimensionamiento adaptable.
 *
 * También puede dibujar imágenes en posiciones absolutas después del texto.
 * Las imágenes SIXEL se redibujan desde cero (su raster no se borra con
 * texto), mientras que Kitty necesita eliminar sus imágenes antes de cada
 * fotograma. iTerm2 asocia la imagen a celdas y desaparece al reescribirlas.
 */
export class AnsiRenderer {
  private static lastOutput: string = '';
  private static lastPlacementSignature: string = '';
  private static lastLines: string[] = [];
  private static hadSixel = false;
  private static hadKitty = false;

  /**
   * Filas cuyo contenido visible cambió. Se usa para el redibujado diferencial:
   * solo se reescriben las líneas afectadas, sin repintar toda la pantalla.
   */
  public static computeChangedRows(previous: string[], next: string[]): number[] {
    const rows = Math.max(previous.length, next.length);
    const changed: number[] = [];
    for (let i = 0; i < rows; i++) {
      if ((previous[i] ?? '') !== (next[i] ?? '')) changed.push(i);
    }
    return changed;
  }

  public static getDimensions(): TerminalDimensions {
    return TerminalAdapter.getDimensions();
  }

  public static getLayout(): ScreenLayout {
    const dim = this.getDimensions();
    return {
      width: dim.columns,
      height: dim.rows,
      contentStartRow: 6,
      contentStartColumn: 2,
      footerRow: Math.max(8, dim.rows - 2),
    };
  }

  /**
   * Invalida el buffer anterior para forzar el redibujado completo
   */
  public static reset(): void {
    // Las imágenes Kitty persisten aunque se borre el texto; se eliminan antes
    // de cambiar de vista o redimensionar para no dejar fantasmas en pantalla.
    if (this.hadKitty) {
      try { process.stdout.write(kittyDeleteAll()); } catch { /* salida no disponible */ }
    }
    this.lastOutput = '';
    this.lastPlacementSignature = '';
    this.lastLines = [];
    this.hadSixel = false;
    this.hadKitty = false;
  }

  /**
   * Dibuja el frame completo garantizando que cada línea borre hasta el final
   * de la fila y que la última fila no cause scroll en la terminal.
   */
  public static render(lines: string[], placements: ImagePlacement[] = []): void {
    const dim = this.getDimensions();
    const width = dim.columns;
    const height = dim.rows;

    // Altura útil segura (height - 1) para evitar el salto de scroll al final del buffer
    const targetRowCount = Math.max(8, height - 1);

    // Ajustar número de líneas exactamente al alto útil
    const frameLines: string[] = [];
    for (let i = 0; i < targetRowCount; i++) {
      const rawLine = i < lines.length ? lines[i] || '' : '';
      const vLen = visibleLength(rawLine);

      let cleanLine = rawLine;
      // Truncar para prevenir desbordamientos que rompan la alineación
      if (vLen >= width) {
        cleanLine = truncate(rawLine, width - 1);
      }

      // \x1b[K borra desde el cursor hasta el final de la fila en pantalla,
      // eliminando completamente cualquier texto residual de vistas anteriores.
      frameLines.push(`${cleanLine}\x1b[K`);
    }

    const placementSignature = placements
      .map((placement) => `${placement.protocol}:${placement.row}:${placement.column}:${placement.widthCells}x${placement.heightCells}:${payloadHash(placement.payload)}`)
      .join('~');

    const fullBuffer = frameLines.join('\n');
    if (fullBuffer === this.lastOutput && placementSignature === this.lastPlacementSignature) {
      return;
    }

    const hasSixel = placements.some((placement) => placement.protocol === 'sixel');
    const hasKitty = placements.some((placement) => placement.protocol === 'kitty');
    const imagesActive = placements.length > 0 || this.hadSixel || this.hadKitty;

    // Redibujado diferencial: sin imágenes y con el mismo número de filas, solo
    // se reescriben las líneas que cambiaron. Evita parpadeo y reduce E/S.
    if (!imagesActive && this.lastLines.length === frameLines.length && this.lastOutput !== '') {
      const changed = this.computeChangedRows(this.lastLines, frameLines);
      if (changed.length === 0) {
        this.lastOutput = fullBuffer;
        this.lastPlacementSignature = placementSignature;
        return;
      }
      let output = '\x1b[?25l';
      for (const row of changed) {
        output += `\x1b[${row + 1};1H${frameLines[row]}`;
      }
      process.stdout.write(output);
      this.lastOutput = fullBuffer;
      this.lastPlacementSignature = placementSignature;
      this.lastLines = frameLines.slice();
      return;
    }

    this.lastOutput = fullBuffer;
    this.lastPlacementSignature = placementSignature;
    this.lastLines = frameLines.slice();

    let prefix = '';
    // SIXEL dibuja píxeles sobre la pantalla: se limpia por completo para no
    // dejar restos de una portada anterior.
    if (hasSixel || this.hadSixel) prefix += '\x1b[2J';
    // Kitty conserva las imágenes hasta que se eliminan.
    if (hasKitty || this.hadKitty) prefix += kittyDeleteAll();

    this.hadSixel = hasSixel;
    this.hadKitty = hasKitty;

    let output = `${prefix}\x1b[H\x1b[?25l${fullBuffer}\x1b[J`;

    for (const placement of placements) {
      const row = Math.max(0, Math.min(targetRowCount - placement.heightCells, placement.row));
      const column = Math.max(0, Math.min(width - 1, placement.column));
      output += `\x1b[${row + 1};${column + 1}H${placement.payload}`;
    }

    process.stdout.write(output);
  }

  /**
   * Limpia la pantalla físicamente y redibuja la vista activa de manera inmediata
   */
  public static forceRepaint(lines: string[], placements: ImagePlacement[] = []): void {
    this.reset();
    TerminalAdapter.clearScreen();
    this.render(lines, placements);
  }
}
