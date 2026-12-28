import { fitLines } from './terminal-layout';
import { truncateAnsi } from '../../../shared/utils/ansi';
import { metrics } from '../../../infrastructure/observability/metrics-service';

/**
 * Geometría y desplazamiento compartidos por todas las vistas.
 *
 * La terminal útil se mide siempre en filas reales: el renderizador ANSI
 * reserva `height - 1` filas para evitar que la última línea provoque scroll.
 * Las vistas construyen su fotograma con `composeViewFrame`, que garantiza
 * exactamente esa altura en cualquier tamaño (40×12 … 180×50).
 */

export interface Viewport {
  width: number;
  height: number;
  frameRows: number;
  compact: boolean;
}

export function resolveViewport(width: number, height: number): Viewport {
  const safeWidth = Math.max(40, Math.min(400, Math.floor(Number.isFinite(width) ? width : 80)));
  const safeHeight = Math.max(12, Math.min(200, Math.floor(Number.isFinite(height) ? height : 24)));
  return {
    width: safeWidth,
    height: safeHeight,
    frameRows: Math.max(1, safeHeight - 1),
    compact: safeHeight < 20 || safeWidth < 70,
  };
}

export interface ScrollHandleResult {
  handled: boolean;
  changed: boolean;
}

/**
 * Estado de desplazamiento vertical para un panel concreto. Cada vista posee
 * su propia instancia para que el scroll sea independiente entre pantallas.
 */
export class ScrollState {
  public offset = 0;
  public maxOffset = 0;
  public viewRows = 1;

  public update(contentRows: number, viewRows: number): void {
    this.viewRows = Math.max(1, Math.floor(viewRows));
    this.maxOffset = Math.max(0, Math.ceil(contentRows) - this.viewRows);
    this.offset = Math.max(0, Math.min(this.maxOffset, this.offset));
  }

  public scrollTo(offset: number): void {
    this.offset = Math.max(0, Math.min(this.maxOffset, Math.floor(offset)));
  }

  public scrollBy(delta: number): void {
    this.scrollTo(this.offset + delta);
  }

  public reset(): void {
    this.offset = 0;
  }

  public get pageSize(): number {
    return Math.max(1, this.viewRows - 1);
  }

  public get isScrollable(): boolean {
    return this.maxOffset > 0;
  }

  /** Interpreta ↑↓, PageUp/PageDown, Home/End y rueda SGR. */
  public handleKey(key: string, contentRows?: number, viewRows?: number): ScrollHandleResult {
    if (contentRows !== undefined || viewRows !== undefined) {
      this.update(contentRows ?? this.maxOffset + this.viewRows, viewRows ?? this.viewRows);
    }
    const before = this.offset;
    let keyHandled = true;
    switch (key) {
      case 'up':
        this.scrollBy(-1);
        break;
      case 'down':
        this.scrollBy(1);
        break;
      case 'wheel-up':
        this.scrollBy(-3);
        break;
      case 'wheel-down':
        this.scrollBy(3);
        break;
      case 'pageup':
        this.scrollBy(-this.pageSize);
        break;
      case 'pagedown':
        this.scrollBy(this.pageSize);
        break;
      case 'home':
        this.scrollTo(0);
        break;
      case 'end':
        this.scrollTo(this.maxOffset);
        break;
      default:
        keyHandled = false;
    }
    if (!keyHandled) return { handled: false, changed: false };
    const changed = this.offset !== before;
    try {
      metrics.recordCounter('scrollEvents');
      if (!changed && (key === 'up' || key === 'down' || key === 'wheel-up' || key === 'wheel-down' || key === 'pageup' || key === 'pagedown')) {
        metrics.recordCounter('scrollFailures');
      }
    } catch {}
    return { handled: true, changed };
  }

  public window<T>(items: T[]): T[] {
    return items.slice(this.offset, this.offset + this.viewRows);
  }
}

export function isScrollKey(key: string): boolean {
  return ['up', 'down', 'wheel-up', 'wheel-down', 'pageup', 'pagedown', 'home', 'end'].includes(key);
}

/**
 * Calcula la ventana de una lista con selección manteniendo el elemento
 * activo visible dentro de `viewRows`.
 */
export function selectionWindow(total: number, selectedIndex: number, viewRows: number): { start: number; end: number } {
  const rows = Math.max(1, Math.floor(viewRows));
  if (total <= 0) return { start: 0, end: 0 };
  const selected = Math.max(0, Math.min(total - 1, selectedIndex));
  if (total <= rows) return { start: 0, end: total };
  const start = Math.max(0, Math.min(total - rows, selected - Math.floor(rows / 2)));
  return { start, end: start + rows };
}

/** Agrega la rueda/teclas de desplazamiento a un panel textual con scroll propio. */
export function scrollPanelKey(scroll: ScrollState, eventKey: string, contentRows: number, viewRows: number): boolean {
  const result = scroll.handleKey(eventKey, contentRows, viewRows);
  return result.handled;
}

export interface ViewFrameOptions {
  width: number;
  height: number;
  header?: string[];
  body?: string[];
  footer?: string[];
  /** Mantiene la cabecera/pie y rellena o recorta el cuerpo exactamente. */
  fill?: boolean;
}

/**
 * Compone cabecera + cuerpo + pie en exactamente `height - 1` líneas. Nunca
 * devuelve más filas de las que la terminal puede mostrar sin hacer scroll.
 */
export function composeViewFrame(options: ViewFrameOptions): string[] {
  const viewport = resolveViewport(options.width, options.height);
  const header = options.header ?? [];
  const footer = options.footer ?? [];
  const reserved = header.length + footer.length;
  const bodyRows = Math.max(0, viewport.frameRows - reserved);
  const body = options.fill === false
    ? (options.body ?? []).slice(0, bodyRows)
    : fitLines(options.body ?? [], bodyRows);
  const frame = [...header.slice(0, viewport.frameRows), ...body, ...footer];
  // Ninguna línea puede superar el ancho real: evita saltos de línea y
  // desplazamientos inesperados del buffer en terminales estrechas.
  return fitLines(frame, viewport.frameRows).map((line) => truncateAnsi(line, viewport.width));
}

/** Recorta una línea a un ancho visible seguro (sin romper secuencias ANSI). */
export function safeWidth(width: number): number {
  return Math.max(20, Math.floor(width));
}
