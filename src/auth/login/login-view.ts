import { ViewInterface, KeyPressEvent, MenuItem } from '../../shared/types/navigation.types';
import { HeaderComponent } from '../../platform/terminal/components/header';
import { FooterComponent } from '../../platform/terminal/components/footer';
import { AuthService } from '../auth-service';
import { COLORS, selectionStyle } from '../../shared/constants/colors.constants';
import { composeViewFrame, resolveViewport, selectionWindow } from '../../platform/terminal/layout/viewport';

export class LoginView implements ViewInterface {
  public id = 'login' as const;
  private selectedIndex = 0;
  private lastMenuRows = 6;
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
    const viewport = resolveViewport(width, height);
    const top: string[] = [
      ...HeaderComponent.render({ width, height, connectedUser: null }),
      `  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Iniciar sesión en Wattpad${COLORS.RESET}`,
    ];
    const footer = FooterComponent.render(['↑↓ Navegar', 'Enter Confirmar', 'Esc Cancelar/Volver', 'Ctrl+C Salir'], width, height);
    const bodyRows = Math.max(1, viewport.frameRows - top.length - footer.length);
    const body: string[] = [];

    if (this.pendingUsername) {
      body.push(`  ${COLORS.SUCCESS}✓ Autenticación completada correctamente.${COLORS.RESET}`);
      body.push('');
      body.push(`  Cuenta: @${this.pendingUsername}`);
      body.push('  Estado: Sesión activa y perfil comprobado');
      body.push('');
      body.push(`  ${COLORS.TEXT_MUTED}Presiona Enter para continuar.${COLORS.RESET}`);
    } else if (this.statusMessage) {
      body.push(`  ${this.isLoading ? COLORS.ORANGE : COLORS.INFO}${this.statusMessage}${COLORS.RESET}`);
      if (this.isLoading && this.authController) body.push(`  ${COLORS.TEXT_MUTED}Esc cancela la operación.${COLORS.RESET}`);
      body.push('');
    }

    if (this.inputMode === 'none' && !this.pendingUsername) {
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
    } else if (this.inputMode === 'token-user') {
      body.push('  Ingresa el nombre de usuario asociado:');
      body.push(`  ${COLORS.ORANGE}❯${COLORS.RESET} ${this.inputUser}_`);
      body.push(`  ${COLORS.TEXT_MUTED}[Enter continúa, Esc cancela]${COLORS.RESET}`);
    } else if (this.inputMode === 'token-val') {
      body.push(`  Usuario: @${this.inputUser}`);
      body.push('  Introduce el token (se oculta mientras escribes):');
      body.push(`  ${COLORS.ORANGE}❯${COLORS.RESET} ${'•'.repeat(Math.min(this.inputToken.length, 32))}_`);
      body.push(`  ${COLORS.TEXT_MUTED}[Enter verifica, Esc cancela]${COLORS.RESET}`);
    }

    return composeViewFrame({ width, height, header: top, body, footer, fill: true });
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
