import { ViewInterface, KeyPressEvent, MenuItem } from '../../shared/types/navigation.types';
import { HeaderComponent } from '../../platform/terminal/components/header';
import { FooterComponent } from '../../platform/terminal/components/footer';
import { MenuListComponent } from '../../platform/terminal/components/menu-list';
import { AuthService } from '../auth-service';
import { COLORS } from '../../shared/constants/colors.constants';

export class LoginView implements ViewInterface {
  public id = 'login' as const;
  private selectedIndex = 0;
  private statusMessage = '';
  private isLoading = false;
  private inputMode: 'none' | 'token-user' | 'token-val' = 'none';
  private inputUser = '';
  private inputToken = '';
  private authController: AbortController | null = null;
  private pendingUsername: string | null = null;
  private onLoginSuccess: () => void;
  private onBack: () => void;
  private onChange: () => void;

  private items: MenuItem[] = [
    { id: 'browser', label: 'Iniciar con Navegador (Oficial)', subtitle: 'Abre una ventana aislada y espera la confirmación real de Wattpad' },
    { id: 'token', label: 'Introducir Token de sesión', subtitle: 'Solo se guardará si Wattpad ofrece una validación verificable' },
    { id: 'back', label: 'Volver', subtitle: 'Regresar a la pantalla de bienvenida' },
  ];

  constructor(onLoginSuccess: () => void, onBack: () => void, onChange: () => void = () => {}) {
    this.onLoginSuccess = onLoginSuccess;
    this.onBack = onBack;
    this.onChange = onChange;
  }

  public render(width: number, height: number): string[] {
    const lines: string[] = [];
    lines.push(...HeaderComponent.render({ width }));
    lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Iniciar sesión en Wattpad${COLORS.RESET}`);
    lines.push('');

    if (this.pendingUsername) {
      lines.push(`  ${COLORS.SUCCESS}✓ Autenticación completada correctamente.${COLORS.RESET}`);
      lines.push('');
      lines.push(`  Cuenta: @${this.pendingUsername}`);
      lines.push('  Estado: Sesión activa y perfil comprobado');
      lines.push('');
      lines.push(`  ${COLORS.TEXT_MUTED}Presiona Enter para continuar.${COLORS.RESET}`);
    } else if (this.statusMessage) {
      lines.push(`  ${this.isLoading ? COLORS.ORANGE : COLORS.INFO}${this.statusMessage}${COLORS.RESET}`);
      if (this.isLoading && this.authController) lines.push(`  ${COLORS.TEXT_MUTED}Esc cancela la operación.${COLORS.RESET}`);
      lines.push('');
    }

    if (this.inputMode === 'none' && !this.pendingUsername) {
      lines.push(...MenuListComponent.render(this.items, this.selectedIndex, { indent: 2, extraSpacing: true }));
    } else if (this.inputMode === 'token-user') {
      lines.push('  Ingresa el nombre de usuario asociado:');
      lines.push(`  ${COLORS.ORANGE}❯${COLORS.RESET} ${this.inputUser}_`);
      lines.push(`  ${COLORS.TEXT_MUTED}[Enter continúa, Esc cancela]${COLORS.RESET}`);
    } else if (this.inputMode === 'token-val') {
      lines.push(`  Usuario: @${this.inputUser}`);
      lines.push('  Introduce el token (se oculta mientras escribes):');
      lines.push(`  ${COLORS.ORANGE}❯${COLORS.RESET} ${'•'.repeat(Math.min(this.inputToken.length, 32))}_`);
      lines.push(`  ${COLORS.TEXT_MUTED}[Enter verifica, Esc cancela]${COLORS.RESET}`);
    }

    const remaining = Math.max(1, height - lines.length - 4);
    for (let i = 0; i < remaining; i++) lines.push('');
    lines.push(...FooterComponent.render(['↑↓ Navegar', 'Enter Confirmar', 'Esc Cancelar/Volver', 'Ctrl+C Salir'], width));
    return lines;
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if (this.authController && event.key === 'escape') {
      this.authController.abort();
      this.statusMessage = 'Cancelando autenticación y cerrando el navegador…';
      this.onChange();
      return;
    }
    if (this.pendingUsername) {
      if (event.key === 'enter') this.onLoginSuccess();
      return;
    }
    if (this.isLoading) return;

    if (this.inputMode === 'token-user') {
      if (event.key === 'escape') {
        this.inputMode = 'none';
        this.inputUser = '';
      } else if (event.key === 'enter') {
        if (this.inputUser.trim()) this.inputMode = 'token-val';
      } else if (event.key === 'backspace') {
        this.inputUser = this.inputUser.slice(0, -1);
      } else if (event.key.length === 1 && !event.ctrl && !event.alt) {
        this.inputUser += event.key;
      }
      return;
    }

    if (this.inputMode === 'token-val') {
      if (event.key === 'escape') {
        this.inputMode = 'none';
        this.inputToken = '';
      } else if (event.key === 'enter' && this.inputToken.trim()) {
        this.isLoading = true;
        this.statusMessage = 'Verificando la credencial con Wattpad…';
        this.onChange();
        const token = this.inputToken;
        try {
          const result = await AuthService.loginWithToken(token, this.inputUser);
          this.statusMessage = result.success ? result.message : `✗ ${result.message}`;
        } finally {
          this.inputToken = '';
          this.isLoading = false;
          this.inputMode = 'none';
          this.onChange();
        }
      } else if (event.key === 'backspace') {
        this.inputToken = this.inputToken.slice(0, -1);
      } else if (event.key.length >= 1 && !event.ctrl && !event.alt) {
        this.inputToken += event.key;
      }
      return;
    }

    if (event.key === 'up') {
      this.selectedIndex = (this.selectedIndex - 1 + this.items.length) % this.items.length;
    } else if (event.key === 'down') {
      this.selectedIndex = (this.selectedIndex + 1) % this.items.length;
    } else if (event.key === 'escape') {
      this.onBack();
    } else if (event.key === 'enter') {
      const selected = this.items[this.selectedIndex];
      if (selected?.id === 'browser') await this.startBrowserLogin();
      else if (selected?.id === 'token') {
        this.inputMode = 'token-user';
        this.inputUser = '';
        this.inputToken = '';
        this.statusMessage = '';
      } else if (selected?.id === 'back') this.onBack();
    }
  }

  private async startBrowserLogin(): Promise<void> {
    this.authController = new AbortController();
    this.isLoading = true;
    this.statusMessage = 'Iniciando autenticación…';
    this.onChange();
    try {
      const result = await AuthService.loginWithBrowser({
        signal: this.authController.signal,
        onProgress: (message) => {
          this.statusMessage = message;
          this.onChange();
        },
      });
      if (result.success && result.session) {
        this.pendingUsername = result.session.username;
        this.statusMessage = '';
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
