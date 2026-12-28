import { ViewInterface, KeyPressEvent, MenuItem } from '../../shared/types/navigation.types';
import { HeaderComponent } from '../../platform/terminal/components/header';
import { FooterComponent } from '../../platform/terminal/components/footer';
import { AuthService } from '../auth-service';
import { COLORS, selectionStyle } from '../../shared/constants/colors.constants';
import { composeViewFrame, resolveViewport, selectionWindow } from '../../platform/terminal/layout/viewport';

export class RegisterView implements ViewInterface {
  public id = 'register' as const;
  private selectedIndex = 0;
  private lastMenuRows = 4;
  private statusMessage = '';
  private isLoading = false;
  private authController: AbortController | null = null;
  private onRegisterSuccess: () => void;
  private onBack: () => void;
  private onChange: () => void;

  private items: MenuItem[] = [
    { id: 'start-register', label: 'Abrir registro oficial de Wattpad', subtitle: 'Crea la cuenta directamente en Wattpad' },
    { id: 'back', label: 'Volver', subtitle: 'Regresar a la pantalla de bienvenida' },
  ];

  constructor(onRegisterSuccess: () => void, onBack: () => void, onChange: () => void = () => {}) {
    this.onRegisterSuccess = onRegisterSuccess;
    this.onBack = onBack;
    this.onChange = onChange;
  }

  public render(width: number, height: number): string[] {
    const viewport = resolveViewport(width, height);
    const top: string[] = [
      ...HeaderComponent.render({ width, height, connectedUser: null }),
      `  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Crear cuenta en Wattpad${COLORS.RESET}`,
      '',
      `  ${COLORS.TEXT_MUTED}El registro se completa directamente en Wattpad.${COLORS.RESET}`,
    ];
    const footer = FooterComponent.render(['↑↓ Navegar', 'Enter Iniciar', 'Esc Cancelar/Volver', 'Ctrl+C Salir'], width, height);
    const bodyRows = Math.max(1, viewport.frameRows - top.length - footer.length);
    const body: string[] = [];
    if (this.statusMessage) {
      body.push(`  ${this.isLoading ? COLORS.ORANGE : COLORS.INFO}${this.statusMessage}${COLORS.RESET}`);
      body.push('');
    }
    if (this.isLoading) {
      body.push(`  ${COLORS.TEXT_MUTED}Esc cancela y cierra el navegador.${COLORS.RESET}`);
      body.push('');
    }
    const remaining = Math.max(1, bodyRows - body.length);
    this.lastMenuRows = Math.max(1, Math.floor(remaining / 2));
    const win = selectionWindow(this.items.length, this.selectedIndex, this.lastMenuRows);
    const activeStyle = selectionStyle();
    for (let i = win.start; i < win.end; i++) {
      const item = this.items[i]!;
      if (i === this.selectedIndex) body.push(`  ${activeStyle} ${COLORS.ORANGE}❯${COLORS.RESET}${activeStyle} ${item.label} ${COLORS.RESET}`);
      else body.push(`    ${COLORS.TEXT_MAIN}${item.label}${COLORS.RESET}`);
      if (item.subtitle) body.push(`      ${COLORS.TEXT_DIM}${item.subtitle}${COLORS.RESET}`);
      if (i < win.end - 1) body.push('');
    }
    return composeViewFrame({ width, height, header: top, body, footer, fill: true });
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if (this.authController && event.key === 'escape') {
      this.authController.abort();
      this.statusMessage = 'Cancelando registro y cerrando el navegador…';
      this.onChange();
      return;
    }
    if (this.isLoading) return;
    const page = Math.max(1, this.lastMenuRows - 1);
    if (event.key === 'up' || event.key === 'wheel-up') this.selectedIndex = (this.selectedIndex - (event.key === 'wheel-up' ? 3 : 1) + this.items.length * 10) % this.items.length;
    else if (event.key === 'down' || event.key === 'wheel-down') this.selectedIndex = (this.selectedIndex + (event.key === 'wheel-down' ? 3 : 1)) % this.items.length;
    else if (event.key === 'pageup') this.selectedIndex = Math.max(0, this.selectedIndex - page);
    else if (event.key === 'pagedown') this.selectedIndex = Math.min(this.items.length - 1, this.selectedIndex + page);
    else if (event.key === 'home') this.selectedIndex = 0;
    else if (event.key === 'end') this.selectedIndex = this.items.length - 1;
    else if (event.key === 'escape') this.onBack();
    else if (event.key === 'enter') {
      const selected = this.items[this.selectedIndex];
      if (selected?.id === 'back') this.onBack();
      else if (selected?.id === 'start-register') await this.startRegistration();
    }
  }

  private async startRegistration(): Promise<void> {
    this.authController = new AbortController();
    this.isLoading = true;
    this.statusMessage = 'Iniciando registro oficial…';
    this.onChange();
    try {
      const result = await AuthService.registerWithBrowser({
        signal: this.authController.signal,
        onProgress: (message) => { this.statusMessage = message; this.onChange(); },
      });
      if (result.success) {
        this.statusMessage = `✓ ${result.message}`;
        this.onRegisterSuccess();
      } else {
        this.statusMessage = `✗ ${result.message}`;
      }
    } finally {
      this.authController = null;
      this.isLoading = false;
      this.onChange();
    }
  }
}
