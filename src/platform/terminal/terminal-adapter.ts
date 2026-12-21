import { COLORS } from '../../shared/constants/colors.constants';

export interface TerminalDimensions {
  columns: number;
  rows: number;
}

/** Secuencias estándar para modo de mouse SGR (1000 = eventos básicos/rueda, 1006 = coordenadas SGR). */
export const MOUSE_ENABLE_SEQ = '\x1b[?1000h\x1b[?1006h';
export const MOUSE_DISABLE_SEQ = '\x1b[?1006l\x1b[?1000l';

/**
 * Indica si el entorno permite intentar activar captura de mouse SGR.
 * Terminales que no lo soportan lo ignoran; nunca debe impedir el uso por teclado.
 */
export function supportsMouseTracking(env: NodeJS.ProcessEnv = process.env): boolean {
  if ((env.WATTPAD_MOUSE || '').trim() === '0') return false;
  if ((env.TERM || '').trim().toLowerCase() === 'dumb') return false;
  return true;
}

/**
 * Adaptador de bajo nivel para la consola, pantalla, modo de mouse y eventos
 * de redimensionamiento.
 */
export class TerminalAdapter {
  private static altBufferActive = false;
  private static mouseActive = false;
  private static resizeListener: (() => void) | null = null;

  public static getWidth(): number {
    return Math.max(40, process.stdout.columns || 80);
  }

  public static getHeight(): number {
    return Math.max(12, process.stdout.rows || 24);
  }

  public static getDimensions(): TerminalDimensions {
    return {
      columns: this.getWidth(),
      rows: this.getHeight(),
    };
  }

  public static isMouseEnabled(): boolean {
    return this.mouseActive;
  }

  public static enableMouse(): void {
    if (!this.mouseActive && process.stdout.isTTY && supportsMouseTracking()) {
      try {
        process.stdout.write(MOUSE_ENABLE_SEQ);
        this.mouseActive = true;
      } catch {
        this.mouseActive = false;
      }
    }
  }

  public static disableMouse(): void {
    if (this.mouseActive && process.stdout.isTTY) {
      try {
        process.stdout.write(MOUSE_DISABLE_SEQ);
      } catch {}
      this.mouseActive = false;
    }
  }

  public static enterAltBuffer(): void {
    if (!this.altBufferActive && process.stdout.isTTY) {
      process.stdout.write('\x1b[?1049h\x1b[?25l'); // Cambia a buffer alternativo y oculta el cursor
      this.altBufferActive = true;
      this.enableMouse();
    }
  }

  public static exitAltBuffer(): void {
    this.disableMouse();
    if (this.altBufferActive && process.stdout.isTTY) {
      process.stdout.write('\x1b[0m\x1b[?25h\x1b[?1049l'); // Restaura atributos, cursor y buffer principal
      this.altBufferActive = false;
    } else if (process.stdout.isTTY) {
      try {
        process.stdout.write('\x1b[0m\x1b[?25h');
      } catch {}
    }
  }

  public static clearScreen(): void {
    process.stdout.write('\x1b[0m\x1b[2J\x1b[3J\x1b[H');
  }

  public static showCursor(): void {
    process.stdout.write(COLORS.SHOW_CURSOR);
  }

  public static hideCursor(): void {
    process.stdout.write(COLORS.HIDE_CURSOR);
  }

  /**
   * Registra la escucha centralizada de redimensionamiento de la terminal.
   */
  public static onResize(callback: (dimensions: TerminalDimensions) => void): void {
    this.removeResizeListener();

    this.resizeListener = () => {
      const dimensions = this.getDimensions();
      callback(dimensions);
    };

    process.stdout.on('resize', this.resizeListener);

    if (process.platform !== 'win32') {
      try {
        process.on('SIGWINCH', this.resizeListener);
      } catch {}
    }
  }

  /**
   * Remueve los listeners de redimensionamiento para evitar fugas de memoria.
   */
  public static removeResizeListener(): void {
    if (this.resizeListener) {
      process.stdout.removeListener('resize', this.resizeListener);
      if (process.platform !== 'win32') {
        try {
          process.removeListener('SIGWINCH', this.resizeListener);
        } catch {}
      }
      this.resizeListener = null;
    }
  }
}
