import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS } from '../../../shared/constants/colors.constants';
import { APP_CONSTANTS } from '../../../shared/constants/app.constants';
import { UpdateCheckResult, UpdateProgress, UpdateService } from '../../../infrastructure/update/update-service';
import { dataStateLine, DataState } from '../../../shared/constants/data-state.constants';
import { openExternalUrl } from '../../../platform/browser/open-external';
import { env } from '../../../shared/config/env.config';
import { LocalStore } from '../../../infrastructure/persistence/local-store';
import { composeViewFrame, resolveViewport, ScrollState } from '../../../platform/terminal/layout/viewport';
import { truncate, wrapText } from '../../../shared/utils/ansi';

function formatBytes(bytes: number | undefined): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return 'tamaño no declarado';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso: string | undefined): string {
  if (!iso) return 'sin fecha';
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'fecha no válida';
}

export class UpdatesView implements ViewInterface {
  public id = 'updates' as const;
  private result: UpdateCheckResult | null = null;
  private loading = false;
  private state: DataState = 'partial';
  private message = 'Cargando última comprobación guardada…';
  private scroll = new ScrollState();
  private progress: UpdateProgress | null = null;
  private installState: 'idle' | 'confirm' | 'installing' | 'success' | 'error' = 'idle';
  private installMessage = 'Sin instalación en curso.';
  private installBackupDir: string | undefined;
  private lastHistoryAt = '';

  constructor(private onBack: () => void, private onUpdate: () => void = () => {}) {
    const cached = UpdateService.getCachedCheck();
    if (cached) {
      this.result = cached;
      this.state = cached.success ? (cached.updateAvailable ? 'fresh' : 'fresh') : 'unavailable';
      this.message = `Última comprobación guardada: ${formatDate(cached.checkedAt)}`;
    }
  }

  public async init(): Promise<void> {
    const settings = LocalStore.loadSettings();
    const cached = UpdateService.getCachedCheck();
    if (cached && !this.result) {
      this.result = cached;
      this.message = `Última comprobación guardada: ${formatDate(cached.checkedAt)}`;
    }
    await this.check(false, settings.updateChannel, settings.updateCheckIntervalHours);
  }

  private async check(force: boolean, channel: 'stable' | 'beta', intervalHours: number): Promise<void> {
    if (this.installState === 'installing') return;
    this.loading = true;
    this.message = 'Comprobando GitHub Releases…';
    this.onUpdate();
    const previous = this.result;
    const result = await UpdateService.checkForUpdate({ force, channel, intervalHours });
    this.loading = false;
    this.lastHistoryAt = new Date().toISOString();
    if (!result.enabled) {
      this.result = null;
      this.state = 'unsupported';
      this.message = 'La comprobación de actualizaciones está desactivada en la configuración de producción.';
    } else if (!result.success) {
      if (previous?.success && previous.release) {
        // Mantener los datos de la última comprobación real y señalar el fallo.
        this.result = previous;
        this.state = 'partial';
        this.message = `No se pudo consultar GitHub: ${result.error || 'error de red'}. Se muestra la última comprobación guardada.`;
      } else {
        this.result = result;
        this.state = 'unavailable';
        this.message = `No se pudo consultar GitHub: ${result.error || 'error de red'}`;
      }
    } else {
      this.result = result;
      this.state = 'fresh';
      this.message = result.updateAvailable
        ? `Nueva versión disponible: v${result.latestVersion}. Puedes instalarla con I (verificada por SHA-256).`
        : `Wattpad CLI v${result.installedVersion} está al día en el canal ${channel}.`;
    }
    this.onUpdate();
  }

  private async install(): Promise<void> {
    const release = this.result?.release;
    if (!release) {
      this.installState = 'error';
      this.installMessage = 'No hay una Release verificada para instalar.';
      return;
    }
    this.installState = 'installing';
    this.installMessage = 'Iniciando instalación verificada…';
    this.progress = { stage: 'preparing', percent: 0, message: this.installMessage };
    this.onUpdate();
    const installed = await UpdateService.installRelease(release, {
      onProgress: (progress) => {
        this.progress = progress;
        this.installMessage = progress.message;
        this.onUpdate();
      },
    });
    if (installed.success) {
      this.installState = 'success';
      this.installBackupDir = installed.backupDir;
      this.installMessage = `v${installed.version} instalada. No se reinició la app automáticamente; cierra y vuelve a abrir Wattpad CLI.`;
    } else {
      this.installState = 'error';
      this.installMessage = `No se instaló la actualización: ${installed.error || 'error desconocido'}`;
    }
    this.onUpdate();
  }

  public render(width: number, height: number): string[] {
    const viewport = resolveViewport(width, height);
    const settings = LocalStore.loadSettings();
    const header = HeaderComponent.render({ width, connectedUser: SessionManager.getUsername(), height });
    const canInstall = Boolean(this.result?.success && this.result.updateAvailable && this.result.release);
    const footerHints = this.installState === 'confirm'
      ? ['Enter Confirmar instalación', 'Esc Cancelar']
      : ['↑↓ Scroll', 'R Comprobar ahora', ...(canInstall ? ['I Instalar'] : []), 'O Abrir Release', 'Esc Volver'];
    const footer = FooterComponent.render(footerHints, width, height);

    const top: string[] = [
      ...header,
      `  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Centro de actualizaciones${COLORS.RESET}`,
      `  ${COLORS.TEXT_DIM}Instalada v${APP_CONSTANTS.VERSION} · Canal ${this.result?.channel || settings.updateChannel} · Auto ${settings.autoUpdates ? `cada ${settings.updateCheckIntervalHours} h` : 'desactivado'}${COLORS.RESET}`,
      dataStateLine(this.state, this.message),
    ];

    const content: string[] = [];
    const maxWidth = Math.max(20, width - 8);
    const result = this.result;
    const release = result?.release;

    content.push('');
    content.push(`  ${COLORS.BOLD}Estado${COLORS.RESET}`);
    content.push(`    ${COLORS.TEXT_MUTED}Instalada:${COLORS.RESET}      v${result?.installedVersion || APP_CONSTANTS.VERSION}`);
    content.push(`    ${COLORS.TEXT_MUTED}Última Release:${COLORS.RESET}  ${result?.latestVersion ? `v${result.latestVersion}` : 'sin datos verificados'}`);
    const statusText = !result
      ? 'sin comprobación disponible'
      : !result.success
        ? 'comprobación fallida'
        : result.updateAvailable
          ? 'actualización disponible'
          : 'al día';
    content.push(`    ${COLORS.TEXT_MUTED}Estado:${COLORS.RESET}          ${statusText}`);
    content.push(`    ${COLORS.TEXT_MUTED}Última comprobación:${COLORS.RESET} ${formatDate(result?.checkedAt)}${result?.checkedAt ? '' : ' · nunca'}`);
    content.push(`    ${COLORS.TEXT_MUTED}Canal / intervalo:${COLORS.RESET} ${result?.channel || settings.updateChannel} · ${settings.updateCheckIntervalHours} h · automático ${settings.autoUpdates ? 'activado' : 'desactivado'}`);
    content.push(`    ${COLORS.TEXT_MUTED}Comprobación en curso:${COLORS.RESET} ${this.loading ? 'sí (consultando GitHub)' : 'no'}`);
    content.push(`    ${COLORS.TEXT_MUTED}Repo:${COLORS.RESET}           github.com/${env.GITHUB_REPOSITORY}`);

    if (release) {
      content.push('');
      content.push(`  ${COLORS.BOLD}Release y descarga${COLORS.RESET}`);
      content.push(`    ${COLORS.TEXT_MUTED}Tag:${COLORS.RESET}       ${release.tag_name}${release.name ? ` · ${release.name}` : ''}`);
      content.push(`    ${COLORS.TEXT_MUTED}Publicada:${COLORS.RESET}  ${formatDate(release.published_at)}`);
      content.push(`    ${COLORS.TEXT_MUTED}Borrador/pre:${COLORS.RESET} ${release.draft ? 'sí' : 'no'} / ${release.prerelease ? 'sí' : 'no'}`);
      if (release.html_url) content.push(`    ${COLORS.TEXT_MUTED}Release:${COLORS.RESET}    ${truncate(release.html_url, maxWidth)}`);
      const expectedZip = `wattpad-cli-v${(result?.latestVersion || release.tag_name.replace(/^v/i, ''))}.zip`;
      const zipAsset = release.assets.find((asset) => asset.name === expectedZip);
      const checksum = release.assets.find((asset) => asset.name === 'SHA256SUMS.txt');
      content.push(`    ${COLORS.TEXT_MUTED}Paquete:${COLORS.RESET}    ${zipAsset ? `${zipAsset.name} (${formatBytes(zipAsset.size)})` : `${expectedZip} no presente en la Release`}`);
      content.push(`    ${COLORS.TEXT_MUTED}Verificación:${COLORS.RESET} ${checksum ? 'SHA256SUMS.txt disponible; SHA-256 + ZIP + staging + backup' : 'SHA256SUMS.txt no presente; no se instalará'}`);
      content.push(`    ${COLORS.TEXT_MUTED}Activos:${COLORS.RESET}    ${release.assets.length} archivo(s) · HTTPS obligatorio`);
    } else {
      content.push('');
      content.push(`  ${COLORS.BOLD}Release y descarga${COLORS.RESET}`);
      content.push(`    ${COLORS.TEXT_MUTED}Sin Release verificada en caché todavía. Pulsa R para comprobar GitHub.${COLORS.RESET}`);
    }

    content.push('');
    content.push(`  ${COLORS.BOLD}Notas de la versión${COLORS.RESET}`);
    if (release?.body?.trim()) {
      const lines = release.body.split(/\r?\n/);
      for (const line of lines) {
        if (!line.trim()) {
          content.push('');
          continue;
        }
        for (const wrapped of wrapText(line, maxWidth)) {
          content.push(`    ${COLORS.TEXT_MUTED}${wrapped}${COLORS.RESET}`);
        }
      }
    } else if (release) {
      content.push(`    ${COLORS.TEXT_MUTED}La Release no incluye notas de cambios.${COLORS.RESET}`);
    } else {
      content.push(`    ${COLORS.TEXT_MUTED}Aún no hay notas disponibles; se muestran al completar una comprobación real.${COLORS.RESET}`);
    }

    content.push('');
    content.push(`  ${COLORS.BOLD}Instalación${COLORS.RESET}`);
    if (this.installState === 'confirm') {
      content.push(`    ${COLORS.WARNING}¿Instalar v${result?.latestVersion}? Se descargará, verificará SHA-256, extraerá y validará antes de sustituir la app.${COLORS.RESET}`);
      content.push(`    ${COLORS.TEXT_MUTED}Se conservará una copia de seguridad y nunca se reiniciará la aplicación automáticamente. Enter confirma · Esc cancela.${COLORS.RESET}`);
    } else if (this.installState === 'installing' && this.progress) {
      const filled = Math.max(0, Math.min(20, Math.round(this.progress.percent / 5)));
      content.push(`    ${COLORS.ORANGE}[${'█'.repeat(filled)}${'░'.repeat(20 - filled)}] ${this.progress.percent}% · ${this.progress.stage}${COLORS.RESET}`);
      content.push(`    ${truncate(this.progress.message, maxWidth)}${COLORS.RESET}`);
    } else if (this.installState === 'success') {
      content.push(`    ${COLORS.SUCCESS}${truncate(this.installMessage, maxWidth)}${COLORS.RESET}`);
      if (this.installBackupDir) content.push(`    ${COLORS.TEXT_DIM}Copia conservada: ${truncate(this.installBackupDir, maxWidth - 20)}${COLORS.RESET}`);
    } else if (this.installState === 'error') {
      content.push(`    ${COLORS.WARNING}${truncate(this.installMessage, maxWidth)}${COLORS.RESET}`);
    } else {
      content.push(`    ${COLORS.TEXT_MUTED}${canInstall ? 'Actualización disponible. Pulsa I para revisar la confirmación de instalación.' : 'Sin instalación en curso. La app no se actualiza ni reinicia sola.'}${COLORS.RESET}`);
    }

    const history = UpdateService.getHistory().slice(0, 5);
    content.push('');
    content.push(`  ${COLORS.BOLD}Historial reciente (${history.length})${COLORS.RESET}`);
    if (history.length === 0) {
      content.push(`    ${COLORS.TEXT_MUTED}Sin comprobaciones registradas todavía.${COLORS.RESET}`);
    } else {
      for (const entry of history) {
        const status = entry.success
          ? (entry.updateAvailable ? `actualización v${entry.latestVersion}` : `al día (v${entry.installedVersion})`)
          : `error: ${entry.error || 'desconocido'}`;
        content.push(`    ${COLORS.TEXT_DIM}${formatDate(entry.checkedAt)} · ${entry.channel} · ${truncate(status, Math.max(12, maxWidth - 30))}${COLORS.RESET}`);
      }
    }
    if (this.lastHistoryAt) {
      content.push(`    ${COLORS.TEXT_DIM}Última actualización de esta vista: ${formatDate(this.lastHistoryAt)}${COLORS.RESET}`);
    }

    const topCount = top.length;
    const bodyRows = Math.max(1, viewport.frameRows - topCount - footer.length);
    this.scroll.update(content.length, bodyRows);
    const body = content.slice(this.scroll.offset, this.scroll.offset + bodyRows);
    return composeViewFrame({ width, height, header: top, body, footer, fill: true });
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if (this.installState === 'installing') {
      return;
    }
    if (this.installState === 'confirm') {
      if (event.key === 'enter') {
        this.installState = 'idle';
        await this.install();
      } else if (event.key === 'escape') {
        this.installState = 'idle';
        this.installMessage = 'Instalación cancelada.';
      } else {
        this.scroll.handleKey(event.key);
      }
      return;
    }
    if (event.key === 'escape') {
      this.onBack();
      return;
    }
    const settings = LocalStore.loadSettings();
    if (event.key.toLowerCase() === 'r' && !event.ctrl) {
      await this.check(true, settings.updateChannel, settings.updateCheckIntervalHours);
      return;
    }
    if ((event.key.toLowerCase() === 'i' || event.key.toLowerCase() === 'a') && !event.ctrl) {
      if (this.result?.success && this.result.updateAvailable && this.result.release) {
        this.installState = 'confirm';
      } else {
        this.installState = 'error';
        this.installMessage = 'No hay una actualización disponible para instalar. Pulsa R para comprobar.';
      }
      return;
    }
    if (event.key === 'enter' || event.key.toLowerCase() === 'o') {
      if (this.installState === 'error' || this.installState === 'success') {
        // Enter sale del mensaje de instalación sin abrir nada.
        this.installState = 'idle';
        return;
      }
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
      return;
    }
    this.scroll.handleKey(event.key);
  }
}
