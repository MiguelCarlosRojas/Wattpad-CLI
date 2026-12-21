import { COLORS, selectionStyle } from '../../../shared/constants/colors.constants';
import { MenuItem } from '../../../shared/types/navigation.types';

export interface MenuListOptions {
  /** Margen lateral izquierdo en espacios (por defecto: 2) */
  indent?: number;
  /** Si debe incluir una línea en blanco entre opciones consecutivas (por defecto: true) */
  extraSpacing?: boolean;
}

export class MenuListComponent {
  public static render(
    items: MenuItem[],
    selectedIndex: number,
    options: MenuListOptions | number = {}
  ): string[] {
    const opts: MenuListOptions = typeof options === 'number' ? { indent: options } : options;
    const indent = opts.indent !== undefined ? opts.indent : 2;
    const extraSpacing = opts.extraSpacing !== undefined ? opts.extraSpacing : true;

    const lines: string[] = [];
    const margin = ' '.repeat(indent);
    const activeStyle = selectionStyle();

    items.forEach((item, index) => {
      const isSelected = index === selectedIndex;
      const badge = item.badge
        ? `   ${item.badgeColor || COLORS.TEXT_DIM}${item.badge}${COLORS.RESET}`
        : '';

      if (isSelected) {
        const plainBadge = item.badge ? `   ${item.badge}` : '';
        lines.push(`${margin}${activeStyle} ${COLORS.ORANGE}❯${COLORS.RESET}${activeStyle} ${item.label}${plainBadge} ${COLORS.RESET}`);
      } else {
        lines.push(`${margin}   ${COLORS.TEXT_MUTED}${item.label}${COLORS.RESET}${badge}`);
      }

      if (item.subtitle) {
        const subColor = isSelected ? COLORS.TEXT_MAIN : COLORS.TEXT_DIM;
        // Sangría uniforme debajo de la opción
        lines.push(`${margin}     ${subColor}${item.subtitle}${COLORS.RESET}`);
      }

      if (extraSpacing && index < items.length - 1) {
        lines.push('');
      }
    });

    return lines;
  }
}
