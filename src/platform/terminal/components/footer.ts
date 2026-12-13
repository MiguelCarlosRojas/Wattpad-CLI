import { COLORS } from '../../../shared/constants/colors.constants';
import { divider } from '../../../shared/utils/ansi';

export class FooterComponent {
  public static render(hints: string[] = ['↑↓ Navegar', 'Enter Seleccionar', 'Esc Volver', 'Ctrl+C Salir'], width: number = 80): string[] {
    const lines: string[] = [];
    const safeWidth = Math.max(20, width);
    lines.push('');
    lines.push(divider(safeWidth - 1));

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
    const reserve = last ? last.plain.length + 3 : 0;
    const formatted: string[] = [];
    let used = 0;

    for (let i = 0; i < entries.length - (last ? 1 : 0); i++) {
      const entry = entries[i]!;
      const extra = formatted.length > 0 ? 3 : 0;
      if (used + entry.plain.length + extra + reserve > budget) continue;
      used += entry.plain.length + extra;
      formatted.push(entry.styled);
    }

    if (last) {
      const extra = formatted.length > 0 ? 3 : 0;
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

    lines.push(`  ${formatted.join('   ')}`);
    return lines;
  }
}
