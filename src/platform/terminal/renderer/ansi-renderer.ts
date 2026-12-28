import { ImagePlacement } from '../../../shared/types/image.types';
import { TerminalAdapter } from '../terminal-adapter';
import { visibleLength, truncateAnsi } from '../../../shared/utils/ansi';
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

/** DEC Synchronized Output: agrupa el fotograma para evitar parpadeo y líneas duplicadas. */
const SYNC_START = '\x1b[?2026h';
const SYNC_END = '\x1b[?2026l';

function payloadHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

/**
 * Desdobla cualquier salto de línea incrustado en una entrada de `lines[]`
 * para garantizar el invariante de 1 elemento = 1 fila física de terminal.
 */
export function normalizeFrameLines(lines: string[]): string[] {
  const result: string[] = [];
  for (const line of lines) {
    if (!line) {
      result.push('');
      continue;
    }
    if (line.includes('\n') || line.includes('\r')) {
      const parts = line.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
      for (const part of parts) result.push(part);
    } else {
      result.push(line);
    }
  }
  return result;
}

/**
 * Renderizador centralizado de terminal ANSI con:
 * - invariante estricto de 1 línea por fila física (sin `\n` internos),
 * - posicionamiento absoluto por fila (`\x1b[row;1H`) en cada actualización,
 * - cierre de estilos y borrado estricto (`\x1b[0m\x1b[K`),
 * - salida sincronizada (`?2026h/?2026l`) para eliminar parpadeo,
 * - redibujado diferencial cuando no hay gráficos raster activos,
 * - recorte seguro de colocaciones gráficas (SIXEL / Kitty / iTerm2).
 */
export class AnsiRenderer {
  private static lastOutput: string = '';
  private static lastPlacementSignature: string = '';
  private static lastLines: string[] = [];
  private static lastWidth: number = 0;
  private static lastHeight: number = 0;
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
      contentStartRow: 1,
      contentStartColumn: 2,
      footerRow: Math.max(1, dim.rows - 1),
    };
  }

  /**
   * Invalida el buffer anterior para forzar el redibujado completo.
   */
  public static reset(): void {
    if (this.hadKitty) {
      try { process.stdout.write(kittyDeleteAll()); } catch { /* salida no disponible */ }
    }
    this.lastOutput = '';
    this.lastPlacementSignature = '';
    this.lastLines = [];
    this.lastWidth = 0;
    this.lastHeight = 0;
    this.hadSixel = false;
    this.hadKitty = false;
  }

  /**
   * Construye las filas exactas que se escribirán en la terminal (útil también
   * para pruebas deterministas sin depender de stdout).
   */
  public static buildFrameLines(lines: string[], width: number, height: number): string[] {
    const safeWidth = Math.max(10, width);
    const targetRowCount = Math.max(1, Math.floor(height) - 1);
    const normalized = normalizeFrameLines(lines);
    const frameLines: string[] = [];

    for (let i = 0; i < targetRowCount; i++) {
      const rawLine = i < normalized.length ? normalized[i] || '' : '';
      const vLen = visibleLength(rawLine);
      const cleanLine = vLen >= safeWidth ? truncateAnsi(rawLine, safeWidth - 1) : rawLine;
      // \x1b[0m evita fugas de fondo/negrita y \x1b[K limpia restos de fotogramas previos.
      frameLines.push(`${cleanLine}\x1b[0m\x1b[K`);
    }

    return frameLines;
  }

  /**
   * Filtra y acota colocaciones gráficas para que nunca salgan del área útil ni
   * invadan posiciones inválidas.
   */
  public static clampPlacements(
    placements: ImagePlacement[],
    width: number,
    targetRowCount: number,
  ): ImagePlacement[] {
    const safe: ImagePlacement[] = [];
    for (const placement of placements) {
      if (!placement.payload) continue;
      if (placement.row < 0 || placement.column < 0) continue;
      if (placement.column >= width) continue;
      if (placement.row >= targetRowCount) continue;
      if (placement.row + placement.heightCells > targetRowCount) continue;
      safe.push(placement);
    }
    return safe;
  }

  /**
   * Dibuja el frame completo garantizando que cada fila se posicione de forma
   * absoluta, limpie hasta el final y no cause scroll ni duplicaciones.
   */
  public static render(lines: string[], placements: ImagePlacement[] = []): void {
    const dim = this.getDimensions();
    const width = dim.columns;
    const height = dim.rows;
    const targetRowCount = Math.max(1, Math.floor(height) - 1);

    const frameLines = this.buildFrameLines(lines, width, height);
    const safePlacements = this.clampPlacements(placements, width, targetRowCount);

    const placementSignature = safePlacements
      .map((placement) => `${placement.protocol}:${placement.row}:${placement.column}:${placement.widthCells}x${placement.heightCells}:${payloadHash(placement.payload)}`)
      .join('~');

    const dimensionsChanged = width !== this.lastWidth || height !== this.lastHeight;
    const fullBuffer = frameLines.join('\n');
    if (
      !dimensionsChanged &&
      fullBuffer === this.lastOutput &&
      placementSignature === this.lastPlacementSignature
    ) {
      return;
    }

    const hasSixel = safePlacements.some((placement) => placement.protocol === 'sixel');
    const hasKitty = safePlacements.some((placement) => placement.protocol === 'kitty');
    const imagesActive = safePlacements.length > 0 || this.hadSixel || this.hadKitty;

    // Redibujado diferencial: sin imágenes raster y con las mismas dimensiones,
    // reescribimos únicamente las filas modificadas mediante coordenadas absolutas.
    if (
      !imagesActive &&
      !dimensionsChanged &&
      this.lastLines.length === frameLines.length &&
      this.lastOutput !== ''
    ) {
      const changed = this.computeChangedRows(this.lastLines, frameLines);
      if (changed.length === 0) {
        this.lastOutput = fullBuffer;
        this.lastPlacementSignature = placementSignature;
        return;
      }
      let output = `${SYNC_START}\x1b[?25l`;
      for (const row of changed) {
        output += `\x1b[${row + 1};1H${frameLines[row]}`;
      }
      output += SYNC_END;
      process.stdout.write(output);
      this.lastOutput = fullBuffer;
      this.lastPlacementSignature = placementSignature;
      this.lastLines = frameLines.slice();
      return;
    }

    this.lastOutput = fullBuffer;
    this.lastPlacementSignature = placementSignature;
    this.lastLines = frameLines.slice();
    this.lastWidth = width;
    this.lastHeight = height;

    let prefix = '';
    if (hasSixel || this.hadSixel || dimensionsChanged) prefix += '\x1b[2J';
    if (hasKitty || this.hadKitty) prefix += kittyDeleteAll();

    this.hadSixel = hasSixel;
    this.hadKitty = hasKitty;

    // Posicionamiento explícito por fila: evita saltos de columna o scroll por \n en ConPTY/Windows Terminal.
    let body = '';
    for (let row = 0; row < frameLines.length; row++) {
      body += `\x1b[${row + 1};1H${frameLines[row]}`;
    }

    let output = `${SYNC_START}\x1b[?25l${prefix}${body}\x1b[${frameLines.length + 1};1H\x1b[0m\x1b[J`;

    for (const placement of safePlacements) {
      output += `\x1b[${placement.row + 1};${placement.column + 1}H${placement.payload}`;
    }

    output += SYNC_END;
    process.stdout.write(output);
  }

  /**
   * Limpia la pantalla físicamente y redibuja la vista activa de manera inmediata.
   */
  public static forceRepaint(lines: string[], placements: ImagePlacement[] = []): void {
    this.reset();
    TerminalAdapter.clearScreen();
    this.render(lines, placements);
  }
}
