import { ViewInterface, KeyPressEvent, MenuItem } from '../../shared/types/navigation.types';
import { HeaderComponent } from '../../platform/terminal/components/header';
import { FooterComponent } from '../../platform/terminal/components/footer';
import { COLORS, selectionStyle } from '../../shared/constants/colors.constants';
import { composeViewFrame, resolveViewport, selectionWindow } from '../../platform/terminal/layout/viewport';
import { truncate } from '../../shared/utils/ansi';

export class WelcomeView implements ViewInterface {
  public id = 'welcome' as const;
  private selectedIndex = 0;
  private lastMenuRows = 6;
  private onSelectOption: (optionId: string) => void;

  private items: MenuItem[] = [
    { id: 'login', label: 'Iniciar sesión', subtitle: 'Accede con tu cuenta de Wattpad' },
    { id: 'register', label: 'Crear cuenta', subtitle: 'Regístrate en el entorno oficial de Wattpad' },
    { id: 'exit', label: 'Salir', subtitle: 'Cerrar la terminal de forma segura' },
  ];

  constructor(onSelectOption: (optionId: string) => void) {
    this.onSelectOption = onSelectOption;
  }

  public render(width: number, height: number): string[] {
    const viewport = resolveViewport(width, height);
    const header = HeaderComponent.render({ width, height, connectedUser: null });
    const top: string[] = [
      ...header,
      `  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Bienvenido a Wattpad CLI${COLORS.RESET}`,
      '',
      `  ${COLORS.TEXT_MUTED}${truncate('Escribe, descubre y administra tus historias.', Math.max(8, width - 4))}${COLORS.RESET}`,
      '',
    ];
    const footer = FooterComponent.render(['↑↓ Navegar', 'Enter Seleccionar', 'Esc Salir', 'Ctrl+C Salir'], width, height);
    const bodyRows = Math.max(1, viewport.frameRows - top.length - footer.length);
    const menuRows = Math.max(1, Math.floor(bodyRows / 2));
    this.lastMenuRows = menuRows;
    const win = selectionWindow(this.items.length, this.selectedIndex, menuRows);
    // Reconstruye el menú conservando el resaltado de la ventana visible.
    const activeStyle = selectionStyle();
    const body: string[] = [];
    for (let i = win.start; i < win.end; i++) {
      const item = this.items[i]!;
      const selected = i === this.selectedIndex;
      const label = truncate(item.label, Math.max(8, width - 8));
      if (selected) {
        body.push(`  ${activeStyle} ${COLORS.ORANGE}❯${COLORS.RESET}${activeStyle} ${label} ${COLORS.RESET}`);
      } else {
        body.push(`    ${COLORS.TEXT_MAIN}${label}${COLORS.RESET}`);
      }
      if (item.subtitle) body.push(`      ${COLORS.TEXT_DIM}${truncate(item.subtitle, Math.max(8, width - 8))}${COLORS.RESET}`);
      if (i < win.end - 1) body.push('');
    }
    return composeViewFrame({ width, height, header: top, body, footer, fill: true });
  }

  public handleKey(event: KeyPressEvent): void {
    const page = Math.max(1, this.lastMenuRows - 1);
    if (event.key === 'up' || event.key === 'wheel-up') {
      this.selectedIndex = (this.selectedIndex - (event.key === 'wheel-up' ? 3 : 1) + this.items.length * 10) % this.items.length;
    } else if (event.key === 'down' || event.key === 'wheel-down') {
      this.selectedIndex = (this.selectedIndex + (event.key === 'wheel-down' ? 3 : 1)) % this.items.length;
    } else if (event.key === 'pageup') {
      this.selectedIndex = Math.max(0, this.selectedIndex - page);
    } else if (event.key === 'pagedown') {
      this.selectedIndex = Math.min(this.items.length - 1, this.selectedIndex + page);
    } else if (event.key === 'home') {
      this.selectedIndex = 0;
    } else if (event.key === 'end') {
      this.selectedIndex = this.items.length - 1;
    } else if (event.key === 'enter') {
      const selected = this.items[this.selectedIndex];
      if (selected) {
        this.onSelectOption(selected.id);
      }
    } else if (event.key === 'escape') {
      this.onSelectOption('exit');
    }
  }
}
