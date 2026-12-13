import { COLORS } from '../../../shared/constants/colors.constants';
import { ASCII_LOGO, APP_CONSTANTS } from '../../../shared/constants/app.constants';
import { SessionManager } from '../../../auth/session/session-manager';
import { PanelComponent } from './panel';
import { joinSides, shortenPath } from '../../../shared/utils/layout';

export interface HeaderOptions {
  subtitle1?: string;
  subtitle2?: string;
  connectedUser?: string | null;
  connectionStatus?: string;
  workingDir?: string;
  width?: number;
}

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  connected: { label: 'Conectado', color: COLORS.SUCCESS },
  offline: { label: 'Sin conexión', color: COLORS.WARNING },
  expired: { label: 'Sesión expirada', color: COLORS.ERROR },
  verifying: { label: 'Verificando', color: COLORS.INFO },
  unauthenticated: { label: 'Sin autenticar', color: COLORS.TEXT_DIM },
};

/**
 * Encabezado común: marca, versión, usuario real, estado de conexión y
 * directorio de trabajo. Se adapta al ancho disponible y siempre deja el borde
 * derecho alineado.
 */
export class HeaderComponent {
  public static render(options: HeaderOptions = {}): string[] {
    const width = Math.max(30, options.width || process.stdout.columns || 80);
    const panelWidth = Math.max(28, width - 1);
    const innerWidth = panelWidth - 4;

    const user = options.connectedUser ?? SessionManager.getUsername();
    const status = options.connectionStatus || STATUS_LABELS[SessionManager.getStatus()]?.label || 'Sin autenticar';
    const statusColor = STATUS_LABELS[SessionManager.getStatus()]?.color || COLORS.TEXT_DIM;

    const brand = `${COLORS.BOLD}${COLORS.ORANGE}◤ ${APP_CONSTANTS.NAME} ◢${COLORS.RESET} ${COLORS.TEXT_DIM}v${APP_CONSTANTS.VERSION}${COLORS.RESET}`;
    const account = user
      ? `${statusColor}●${COLORS.RESET} ${COLORS.TEXT_MAIN}@${user}${COLORS.RESET} ${COLORS.TEXT_DIM}·${COLORS.RESET} ${statusColor}${status}${COLORS.RESET}`
      : `${COLORS.TEXT_DIM}○ Sin autenticar${COLORS.RESET}`;
    const tagline = `${COLORS.TEXT_MUTED}${APP_CONSTANTS.TAGLINE} · Descubre, lee y escribe historias${COLORS.RESET}`;
    const cwd = `${COLORS.TEXT_DIM}${shortenPath(options.workingDir || process.cwd(), Math.min(32, Math.floor(innerWidth * 0.34)))}${COLORS.RESET}`;

    let content: string[];

    // En terminales amplias se muestra el logotipo de tres líneas junto a los
    // datos reales; en anchos menores prima el espacio para el contenido.
    if (innerWidth >= 100) {
      const logo = ASCII_LOGO.map((line) => `${COLORS.ORANGE}${line}${COLORS.RESET}`);
      content = [
        joinSides(`${logo[0]}  ${brand}`, account, innerWidth, 2),
        joinSides(`${logo[1]}  ${tagline}`, cwd, innerWidth, 2),
        `${logo[2]}  ${COLORS.TEXT_DIM}${APP_CONSTANTS.DESCRIPTION}${COLORS.RESET}`,
      ];
    } else {
      content = [joinSides(brand, account, innerWidth, 2)];
      if (innerWidth >= 56) {
        if (innerWidth >= 88) content.push(joinSides(tagline, cwd, innerWidth, 2));
        else content.push(tagline);
      }
      if (!user && options.subtitle1) content[0] = joinSides(brand, options.subtitle1, innerWidth, 2);
    }

    return [
      ...PanelComponent.render({
        width: panelWidth,
        lines: content,
        borderColor: COLORS.BORDER,
        paddingX: 1,
      }),
      '',
    ];
  }
}
