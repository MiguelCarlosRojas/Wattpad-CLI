import { ViewInterface, KeyPressEvent, MenuItem } from '../../shared/types/navigation.types';
import { HeaderComponent } from '../../platform/terminal/components/header';
import { FooterComponent } from '../../platform/terminal/components/footer';
import { MenuListComponent } from '../../platform/terminal/components/menu-list';
import { AuthService } from '../auth-service';
import { COLORS } from '../../shared/constants/colors.constants';

export class RegisterView implements ViewInterface {
  public id = 'register' as const;
  private selectedIndex = 0;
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
    const lines: string[] = [...HeaderComponent.render({ width })];
    lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Crear cuenta en Wattpad${COLORS.RESET}`, '');
    lines.push(`  ${COLORS.TEXT_MUTED}El registro se completa directamente en Wattpad.${COLORS.RESET}`, '');
    if (this.statusMessage) lines.push(`  ${this.isLoading ? COLORS.ORANGE : COLORS.INFO}${this.statusMessage}${COLORS.RESET}`, '');
    if (this.isLoading) lines.push(`  ${COLORS.TEXT_MUTED}Esc cancela y cierra el navegador.${COLORS.RESET}`, '');
    lines.push(...MenuListComponent.render(this.items, this.selectedIndex, { indent: 2, extraSpacing: true }));
    const remaining = Math.max(1, height - lines.length - 4);
    for (let i = 0; i < remaining; i++) lines.push('');
    lines.push(...FooterComponent.render(['↑↓ Navegar', 'Enter Iniciar', 'Esc Cancelar/Volver', 'Ctrl+C Salir'], width));
    return lines;
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if (this.authController && event.key === 'escape') {
      this.authController.abort();
      this.statusMessage = 'Cancelando registro y cerrando el navegador…';
      this.onChange();
      return;
    }
    if (this.isLoading) return;
    if (event.key === 'up') this.selectedIndex = (this.selectedIndex - 1 + this.items.length) % this.items.length;
    else if (event.key === 'down') this.selectedIndex = (this.selectedIndex + 1) % this.items.length;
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
