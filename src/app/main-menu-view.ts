import { ViewInterface, KeyPressEvent, MenuItem, ScreenId } from '../shared/types/navigation.types';
import { HeaderComponent } from '../platform/terminal/components/header';
import { FooterComponent } from '../platform/terminal/components/footer';
import { MenuListComponent } from '../platform/terminal/components/menu-list';
import { SessionManager } from '../auth/session/session-manager';
import { COLORS } from '../shared/constants/colors.constants';

export class MainMenuView implements ViewInterface {
  public id = 'main-menu' as const;
  private selectedIndex = 0;
  private onNavigate: (screen: ScreenId) => void;

  // Opciones que cuentan con una pantalla o acción disponible.
  private items: MenuItem[] = [
    { id: 'search', label: 'Buscar novelas', subtitle: 'Descubre y filtra historias disponibles en Wattpad', badge: 'WATTPAD', badgeColor: COLORS.SUCCESS },
    { id: 'inbox', label: 'Comentarios y actividad', subtitle: 'Recuentos públicos reales y enlaces a la página oficial', badge: 'NAVEGADOR', badgeColor: COLORS.INFO },
    { id: 'notifications', label: 'Notificaciones', subtitle: 'Se consultan en el sitio oficial; la CLI no las lee', badge: 'REQUIERE WATTPAD', badgeColor: COLORS.WARNING },
    { id: 'library', label: 'Biblioteca', subtitle: 'Tus historias guardadas en Wattpad', badge: 'WATTPAD', badgeColor: COLORS.SUCCESS },
    { id: 'my-stories', label: 'Mis historias', subtitle: 'Publicaciones remotas y manuscritos locales', badge: 'WATTPAD + LOCAL', badgeColor: COLORS.INFO },
    { id: 'create-story', label: 'Crear historia', subtitle: 'Crea un manuscrito local y capítulos sin conexión', badge: 'LOCAL', badgeColor: COLORS.INFO },
    { id: 'profile', label: 'Mi perfil', subtitle: 'Perfil validado de la cuenta conectada', badge: 'WATTPAD', badgeColor: COLORS.SUCCESS },
    { id: 'settings', label: 'Configuración', subtitle: 'Preferencias locales de Wattpad CLI', badge: 'LOCAL', badgeColor: COLORS.INFO },
    { id: 'updates', label: 'Actualizaciones', subtitle: 'Comprobar actualizaciones de Wattpad CLI', badge: 'GITHUB', badgeColor: COLORS.SUCCESS },
    { id: 'logout', label: 'Cerrar sesión', subtitle: 'Desconectar esta cuenta de este dispositivo' },
  ];

  constructor(onNavigate: (screen: ScreenId) => void) {
    this.onNavigate = onNavigate;
  }

  public render(width: number, height: number): string[] {
    const lines: string[] = [];
    const user = SessionManager.getUsername();

    // Encabezado oficial con usuario conectado
    lines.push(...HeaderComponent.render({ width, connectedUser: user }));

    // Título de la sección con margen de 2 espacios
    lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Menú principal${COLORS.RESET}`);
    lines.push('');

    // Lista con espaciado consistente e indentación de 2 espacios
    const menuLines = MenuListComponent.render(this.items, this.selectedIndex, {
      indent: 2,
      extraSpacing: false,
    });
    lines.push(...menuLines);

    const currentLines = lines.length;
    const remaining = Math.max(1, height - currentLines - 4);
    for (let i = 0; i < remaining; i++) {
      lines.push('');
    }

    // Pie con navegación oficial
    lines.push(...FooterComponent.render(['↑↓ Navegar', 'Enter Abrir', 'Ctrl+P Comandos', 'Ctrl+C Salir'], width));
    return lines;
  }

  public handleKey(event: KeyPressEvent): void {
    if (event.key === 'up') {
      this.selectedIndex = (this.selectedIndex - 1 + this.items.length) % this.items.length;
    } else if (event.key === 'down') {
      this.selectedIndex = (this.selectedIndex + 1) % this.items.length;
    } else if (event.key === 'enter') {
      const selected = this.items[this.selectedIndex];
      if (selected) {
        this.onNavigate(selected.id as ScreenId);
      }
    }
  }
}
