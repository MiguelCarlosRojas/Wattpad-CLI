import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS } from '../../../shared/constants/colors.constants';
import { openExternalUrl } from '../../../platform/browser/open-external';
import { env } from '../../../shared/config/env.config';
import { dataStateLine } from '../../../shared/constants/data-state.constants';

/**
 * Las notificaciones de cuenta solo están disponibles en la interfaz oficial
 * de Wattpad. No existe un endpoint autorizado y verificado para leerlas desde
 * la CLI; la antigua ruta devolvía HTTP 404 y no se vuelve a consultar.
 */
export class NotificationsView implements ViewInterface {
  public id = 'notifications' as const;
  private message = 'No hay una interfaz autorizada para leer notificaciones desde la CLI.';

  constructor(private onBack: () => void) {}

  public render(width: number, height: number): string[] {
    const lines = HeaderComponent.render({ width, connectedUser: SessionManager.getUsername() });
    lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Notificaciones de Wattpad${COLORS.RESET}`, '');
    lines.push(`  ${COLORS.WARNING}No consultadas desde la CLI.${COLORS.RESET} ${COLORS.TEXT_MUTED}No se presenta un 404 como una lista vacía.${COLORS.RESET}`);
    lines.push('');
    lines.push(dataStateLine('unsupported', 'La cuenta y sus avisos se consultan en el sitio oficial.'));
    lines.push('');
    lines.push(`  ${COLORS.TEXT_MUTED}${this.message}${COLORS.RESET}`);
    lines.push(`  ${COLORS.TEXT_DIM}La CLI no simula notificaciones, no usa scraping y no consulta rutas retiradas.${COLORS.RESET}`);
    lines.push('');
    lines.push(`  ${COLORS.INFO}${env.WATTPAD_BASE_URL}/notifications${COLORS.RESET}`);
    lines.push(`  ${COLORS.TEXT_DIM}La página conserva el destino y solicita iniciar sesión si la sesión del navegador no está activa.${COLORS.RESET}`);
    while (lines.length < height - 2) lines.push('');
    lines.push(...FooterComponent.render(['Enter Abrir Wattpad', 'O Abrir Wattpad', 'Esc Volver'], width));
    return lines;
  }

  public handleKey(event: KeyPressEvent): void {
    if (event.key === 'escape') {
      this.onBack();
      return;
    }
    if (event.key === 'enter' || event.key.toLowerCase() === 'o') {
      try {
        openExternalUrl(`${env.WATTPAD_BASE_URL}/notifications`);
        this.message = 'Wattpad se abrió en el navegador. Inicia sesión allí si es necesario para ver tus notificaciones.';
      } catch (error) {
        this.message = error instanceof Error ? error.message : 'No se pudo abrir Wattpad.';
      }
    }
  }
}
