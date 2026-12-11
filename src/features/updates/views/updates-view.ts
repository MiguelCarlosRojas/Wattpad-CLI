import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS } from '../../../shared/constants/colors.constants';
import { APP_CONSTANTS } from '../../../shared/constants/app.constants';
import { UpdateCheckResult, UpdateService } from '../../../infrastructure/update/update-service';
import { dataStateLine, DataState } from '../../../shared/constants/data-state.constants';
import { openExternalUrl } from '../../../platform/browser/open-external';
import { env } from '../../../shared/config/env.config';

export class UpdatesView implements ViewInterface {
  public id = 'updates' as const;
  private result: UpdateCheckResult | null = null;
  private loading = false;
  private state: DataState = 'partial';
  private message = 'Comprobando actualizaciones de Wattpad CLI...';

  constructor(private onBack: () => void) {}

  public async init(): Promise<void> {
    await this.check(false);
  }

  private async check(force: boolean): Promise<void> {
    this.loading = true;
    this.message = 'Comprobando GitHub Releases...';
    const result = await UpdateService.checkForUpdate({ force });
    this.loading = false;
    this.result = result;
    if (!result.enabled) {
      this.state = 'unsupported';
      this.message = 'La comprobación de actualizaciones está desactivada en la configuración de producción.';
    } else if (!result.success) {
      this.state = 'unavailable';
      this.message = `No se pudo consultar GitHub: ${result.error || 'error de red'}`;
    } else if (result.updateAvailable) {
      this.state = 'fresh';
      this.message = `Nueva versión disponible: v${result.latestVersion}. La instalación se realiza con "wattpad /update".`;
    } else {
      this.state = 'fresh';
      this.message = `Wattpad CLI v${result.installedVersion} está al día en el canal ${env.UPDATE_CHANNEL}.`;
    }
  }

  public render(width: number, height: number): string[] {
    const lines = HeaderComponent.render({ width, connectedUser: SessionManager.getUsername() });
    lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Actualizaciones${COLORS.RESET}`);
    lines.push(`  ${COLORS.TEXT_DIM}Versión instalada: v${APP_CONSTANTS.VERSION} · Canal: ${env.UPDATE_CHANNEL}${COLORS.RESET}`);
    lines.push('');
    lines.push(dataStateLine(this.state, this.message));
    lines.push('');

    if (this.loading) {
      lines.push(`  ${COLORS.ORANGE}Consultando GitHub...${COLORS.RESET}`);
    } else if (this.result?.success && this.result.release) {
      const release = this.result.release;
      lines.push(`    ${COLORS.TEXT_MUTED}Release:${COLORS.RESET}        ${release.tag_name}${release.name ? ` · ${release.name}` : ''}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Publicada:${COLORS.RESET}      ${release.published_at ? new Date(release.published_at).toLocaleString() : 'sin fecha'}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Actualización:${COLORS.RESET}   ${this.result.updateAvailable ? 'disponible' : 'no necesaria'}`);
      if (release.html_url) lines.push(`    ${COLORS.TEXT_MUTED}Release web:${COLORS.RESET}    ${release.html_url}`);
      lines.push('');
      if (release.body) {
        lines.push(`  ${COLORS.BOLD}Notas de la Release${COLORS.RESET}`);
        release.body.split(/\r?\n/).filter(Boolean).slice(0, Math.max(3, height - 20)).forEach((line) => {
          lines.push(`    ${COLORS.TEXT_MUTED}${line.slice(0, Math.max(20, width - 8))}${COLORS.RESET}`);
        });
      }
      lines.push('');
      lines.push(`  ${COLORS.TEXT_DIM}Para descargar, verificar SHA-256 e instalar: wattpad /update${COLORS.RESET}`);
    } else if (this.result && !this.result.success) {
      lines.push(`  ${COLORS.TEXT_MUTED}No se modificó la aplicación instalada.${COLORS.RESET}`);
    }

    while (lines.length < height - 2) lines.push('');
    lines.push(...FooterComponent.render(['R Comprobar ahora', 'Enter Abrir Release', 'O Abrir Release', 'Esc Volver'], width));
    return lines;
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if (event.key === 'escape') {
      this.onBack();
      return;
    }
    if (event.key.toLowerCase() === 'r' && !event.ctrl) {
      await this.check(true);
      return;
    }
    if (event.key === 'enter' || event.key.toLowerCase() === 'o') {
      const url = this.result?.release?.html_url;
      if (!url) {
        this.message = 'No hay una Release verificada que abrir.';
        this.state = 'unavailable';
        return;
      }
      try {
        openExternalUrl(url);
        this.message = 'Release abierta en el navegador.';
        this.state = 'browser';
      } catch (error) {
        this.message = error instanceof Error ? error.message : 'No se pudo abrir la Release.';
        this.state = 'unavailable';
      }
    }
  }
}
