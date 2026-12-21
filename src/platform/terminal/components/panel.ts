import { COLORS } from '../../../shared/constants/colors.constants';
import { truncate, visibleLength } from '../../../shared/utils/ansi';
import { padVisible } from '../../../shared/utils/layout';

/**
 * Panel con borde redondeado y ancho visible exacto.
 *
 * Cada línea devuelta mide `width` caracteres visibles, así que los paneles se
 * pueden componer en columnas sin desalinear el texto ni tapar imágenes.
 */

export interface PanelOptions {
  width: number;
  height?: number;
  title?: string;
  lines?: string[];
  paddingX?: number;
  borderColor?: string;
  titleColor?: string;
}

export class PanelComponent {
  public static render(options: PanelOptions): string[] {
    const width = Math.max(6, Math.floor(options.width));
    const paddingX = Math.max(0, Math.min(3, options.paddingX ?? 1));
    const innerWidth = Math.max(1, width - 2 - paddingX * 2);
    const border = options.borderColor ?? COLORS.BORDER;
    const titleColor = options.titleColor ?? COLORS.TEXT_MUTED;

    const body = (options.lines ?? [])
      .flatMap((line) => line.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n'))
      .map((line) => truncate(line, innerWidth));
    if (options.height !== undefined) {
      const bodyRows = Math.max(1, Math.floor(options.height) - 2);
      while (body.length < bodyRows) body.push('');
      body.length = Math.min(body.length, bodyRows);
    }

    const top = this.topBorder(width, options.title, border, titleColor);
    const bottom = `${border}╰${'─'.repeat(width - 2)}╯${COLORS.RESET}`;
    const pad = ' '.repeat(paddingX);

    const content = body.map((line) =>
      `${border}│${COLORS.RESET}${pad}${padVisible(line, innerWidth)}${pad}${border}│${COLORS.RESET}`,
    );

    return [top, ...content, bottom];
  }

  private static topBorder(width: number, title: string | undefined, border: string, titleColor: string): string {
    if (!title) return `${border}╭${'─'.repeat(width - 2)}╮${COLORS.RESET}`;
    const maxTitle = Math.max(1, width - 7);
    const label = truncate(title, maxTitle);
    const prefix = `╭─ ${titleColor}${label}${COLORS.RESET}${border} `;
    const used = 4 + visibleLength(label);
    const dashes = Math.max(0, width - used - 1);
    return `${border}${prefix}${'─'.repeat(dashes)}╮${COLORS.RESET}`;
  }
}
