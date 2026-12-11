import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS } from '../../../shared/constants/colors.constants';
import { formatNumber } from '../../../shared/utils/string-utils';
import { openExternalUrl } from '../../../platform/browser/open-external';
import { WattpadApiClient } from '../../../infrastructure/wattpad/wattpad-api';
import { WattpadUserProfile } from '../../../shared/types/auth.types';
import { DataState, dataStateLine } from '../../../shared/constants/data-state.constants';
import { env } from '../../../shared/config/env.config';

export class ProfileView implements ViewInterface {
  public id = 'profile' as const;
  private profile: WattpadUserProfile | null = null;
  private state: DataState = 'fresh';
  private loading = false;
  private message = '';

  constructor(private onBack: () => void) {}

  public async init(): Promise<void> {
    await this.loadProfile();
  }

  private async loadProfile(): Promise<void> {
    const session = SessionManager.getSession();
    if (!session) {
      this.profile = null;
      this.state = 'unavailable';
      this.message = 'No hay una sesión iniciada.';
      return;
    }
    this.loading = true;
    this.state = 'partial';
    this.message = 'Consultando el perfil en Wattpad...';
    const profile = await WattpadApiClient.getProfile(session.username, session, session.userId);
    this.loading = false;
    if (!profile) {
      this.profile = session.profile || null;
      this.state = this.profile ? 'partial' : 'unavailable';
      this.message = this.profile
        ? 'Wattpad no confirmó todos los campos; se muestran solo datos reales de la sesión guardada.'
        : 'Wattpad no devolvió el perfil y la sesión no contiene un perfil validado.';
      return;
    }
    this.profile = profile;
    const complete = profile.followers !== undefined && profile.following !== undefined && profile.publishedStories !== undefined;
    this.state = complete ? 'fresh' : 'partial';
    this.message = complete
      ? `Perfil actualizado desde Wattpad · ${new Date(profile.fetchedAt).toLocaleTimeString()}`
      : 'Perfil actualizado; Wattpad no expuso todos los contadores.';
  }

  public render(width: number, height: number): string[] {
    const lines = HeaderComponent.render({ width, connectedUser: SessionManager.getUsername() });
    lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Mi perfil${COLORS.RESET}`);
    lines.push(`  ${COLORS.TEXT_DIM}Se muestran únicamente campos obtenidos de la sesión o de Wattpad.${COLORS.RESET}`);
    lines.push('');
    lines.push(dataStateLine(this.state, this.message));
    lines.push('');

    if (this.loading) {
      lines.push(`  ${COLORS.ORANGE}Consultando Wattpad...${COLORS.RESET}`);
    } else if (this.profile) {
      const p = this.profile;
      lines.push(`  ${COLORS.BOLD}${COLORS.ORANGE}${p.displayName}${COLORS.RESET} ${COLORS.TEXT_MUTED}@${p.username}${COLORS.RESET}`);
      lines.push('');
      lines.push(`    ${COLORS.TEXT_MUTED}ID:${COLORS.RESET}                   ${p.id}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Seguidores:${COLORS.RESET}           ${p.followers === undefined ? 'no informado' : formatNumber(p.followers)}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Siguiendo:${COLORS.RESET}            ${p.following === undefined ? 'no informado' : formatNumber(p.following)}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Historias publicadas:${COLORS.RESET} ${p.publishedStories === undefined ? 'no informado' : p.publishedStories}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Verificado:${COLORS.RESET}            ${p.verified === undefined ? 'no informado' : p.verified ? 'sí' : 'no'}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Última consulta:${COLORS.RESET}      ${new Date(p.fetchedAt).toLocaleString()}`);
      if (p.avatarUrl) lines.push(`    ${COLORS.TEXT_MUTED}Avatar:${COLORS.RESET}               ${p.avatarUrl}`);
      if (p.description) {
        lines.push('');
        lines.push(`    ${COLORS.TEXT_MUTED}Descripción:${COLORS.RESET}`);
        lines.push(`      ${COLORS.TEXT_MAIN}${p.description}${COLORS.RESET}`);
      }
      lines.push('');
      lines.push(`  ${COLORS.TEXT_DIM}Perfil oficial: ${p.profileUrl || `${env.WATTPAD_BASE_URL}/user/${encodeURIComponent(p.username)}`}${COLORS.RESET}`);
    } else {
      lines.push(`  ${COLORS.TEXT_MUTED}No hay datos de perfil que mostrar.${COLORS.RESET}`);
    }

    while (lines.length < height - 2) lines.push('');
    lines.push(...FooterComponent.render(['R Actualizar', 'O Abrir perfil en Wattpad', 'Esc Volver'], width));
    return lines;
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if (event.key === 'escape') {
      this.onBack();
      return;
    }
    if (event.key.toLowerCase() === 'r' && !event.ctrl) {
      await this.loadProfile();
      return;
    }
    if (event.key.toLowerCase() === 'o') {
      const url = this.profile?.profileUrl;
      if (!url) {
        this.message = 'No hay una URL de perfil confirmada.';
        this.state = 'partial';
        return;
      }
      try {
        openExternalUrl(url);
        this.message = 'Perfil abierto en el navegador.';
        this.state = 'browser';
      } catch (error) {
        this.message = error instanceof Error ? error.message : 'No se pudo abrir el perfil.';
        this.state = 'unavailable';
      }
    }
  }
}
