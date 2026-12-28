import { COLORS } from '../../../shared/constants/colors.constants';
import { divider } from '../../../shared/utils/ansi';

export class FooterComponent {
  public static render(
    hints: string[] = ['↑↓ Navegar', 'Enter Seleccionar', 'Esc Volver', 'Ctrl+C Salir'],
    width: number = 80,
    height?: number,
  ): string[] {
    const safeWidth = Math.max(20, width);
    const compact = height !== undefined && (height < 20 || safeWidth < 70);
    const formatted = this.formatHints(hints, safeWidth);

    if (compact) {
      return [`  ${formatted.join('  ')}`];
    }

    const lines: string[] = [];
    lines.push('');
    lines.push(divider(safeWidth - 1));
    lines.push(`  ${formatted.join('   ')}`);
    return lines;
  }

  /** Pie de una sola fila: nunca consume espacio de scroll en terminales pequeñas. */
  public static renderCompact(hints: string[] = ['↑↓ Navegar', 'Esc Volver'], width: number = 80): string[] {
    const safeWidth = Math.max(20, width);
    return [`  ${this.formatHints(hints, safeWidth).join('  ')}`];
  }

  private static formatHints(hints: string[], safeWidth: number): string[] {
    // Se reserva espacio para la última ayuda (normalmente salir) y se rellena
    // con las intermedias que quepan. Nunca se desborda la línea.
    const budget = Math.max(14, safeWidth - 4);
    const entries = hints.map((hint) => {
      const parts = hint.split(' ');
      const key = parts[0] || '';
      const desc = parts.slice(1).join(' ');
      return { key, desc, plain: `${key} ${desc}`, styled: `${COLORS.ORANGE}${key}${COLORS.RESET} ${COLORS.TEXT_MUTED}${desc}${COLORS.RESET}` };
    });

    const last = entries.length > 1 ? entries[entries.length - 1]! : null;
    const reserve = last ? last.plain.length + (safeWidth < 70 ? 2 : 3) : 0;
    const separator = safeWidth < 70 ? 2 : 3;
    const formatted: string[] = [];
    let used = 0;

    for (let i = 0; i < entries.length - (last ? 1 : 0); i++) {
      const entry = entries[i]!;
      const extra = formatted.length > 0 ? separator : 0;
      if (used + entry.plain.length + extra + reserve > budget) continue;
      used += entry.plain.length + extra;
      formatted.push(entry.styled);
    }

    if (last) {
      const extra = formatted.length > 0 ? separator : 0;
      if (used + last.plain.length + extra > budget) {
        formatted.length = 0;
        used = 0;
      }
      formatted.push(last.styled);
    }

    if (formatted.length === 0) {
      const parts = hints[0]?.split(' ') || ['Esc', 'Volver'];
      formatted.push(`${COLORS.ORANGE}${parts[0]}${COLORS.RESET} ${COLORS.TEXT_MUTED}${parts.slice(1).join(' ')}${COLORS.RESET}`);
    }

    return formatted;
  }
}
