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
import { ImagePlacement } from '../../../shared/types/image.types';
import { presentImage } from '../../images/image-presenter';
import { ImageService } from '../../../infrastructure/images/image-service';
import { composeSideBySide } from '../../../shared/utils/layout';
import { isScrollKey } from '../../../platform/terminal/layout/viewport';
import { composeViewFrame, resolveViewport, ScrollState } from '../../../platform/terminal/layout/viewport';
import { truncate, wrapText } from '../../../shared/utils/ansi';

import type { ImageKind } from '../../../infrastructure/images/image-service';
export interface ProfileImagePreviewPayload {
  title: string;
  subtitle?: string;
  coverUrl?: string;
  avatarUrl?: string;
  storyUrl?: string;
  kind?: ImageKind;
}

export class ProfileView implements ViewInterface {
  public id = 'profile' as const;
  private profile: WattpadUserProfile | null = null;
  private state: DataState = 'fresh';
  private loading = false;
  private message = '';
  private scroll = new ScrollState();
  private active = true;
  private loadSeq = 0;
  private graphics: ImagePlacement[] = [];

  private readonly onImageReady = (): void => {
    if (this.active) this.onUpdate();
  };

  constructor(
    private onBack: () => void,
    private onUpdate: () => void = () => {},
    private onPreviewImage?: (payload: ProfileImagePreviewPayload) => void,
  ) {}

  public async init(): Promise<void> {
    this.active = true;
    await this.loadProfile();
  }

  public onEnter(): void {
    this.active = true;
  }

  public onLeave(): void {
    this.active = false;
    ImageService.unsubscribe(this.onImageReady);
  }

  private async loadProfile(): Promise<void> {
    const session = SessionManager.getSession();
    if (!session) {
      this.profile = null;
      this.state = 'unavailable';
      this.message = 'No hay una sesión iniciada.';
      return;
    }
    const seq = ++this.loadSeq;
    this.loading = true;
    this.state = 'partial';
    this.message = 'Consultando el perfil en Wattpad…';
    const profile = await WattpadApiClient.getProfile(session.username, session, session.userId);
    if (!this.active || seq !== this.loadSeq) return;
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
    this.graphics = [];
    const viewport = resolveViewport(width, height);
    const { compact } = viewport;

    const top = [
      ...HeaderComponent.render({ width, connectedUser: SessionManager.getUsername(), height }),
      `  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Mi perfil${COLORS.RESET}`,
      dataStateLine(this.state, truncate(this.message, Math.max(16, width - 16))),
      ...(!compact ? [''] : []),
    ];

    const bodyStartRow = top.length;
    const contentLines: string[] = [];
    let pendingAvatarPlacement: { placement: Omit<ImagePlacement, 'row' | 'column'>; contentRow: number } | null = null;

    if (this.loading) {
      contentLines.push(`  ${COLORS.ORANGE}Consultando Wattpad…${COLORS.RESET}`);
    } else if (this.profile) {
      const p = this.profile;
      const infoLines: string[] = [
        `${COLORS.BOLD}${COLORS.ORANGE}${p.displayName}${COLORS.RESET} ${COLORS.TEXT_MUTED}@${p.username}${COLORS.RESET}`,
        `${COLORS.TEXT_MUTED}ID:${COLORS.RESET} ${p.id}  ·  ${COLORS.TEXT_MUTED}Verificado:${COLORS.RESET} ${p.verified === undefined ? 'no informado' : p.verified ? 'sí' : 'no'}`,
        `${COLORS.TEXT_MUTED}Seguidores:${COLORS.RESET} ${p.followers === undefined ? 'no informado' : formatNumber(p.followers)}  ·  ${COLORS.TEXT_MUTED}Siguiendo:${COLORS.RESET} ${p.following === undefined ? 'no informado' : formatNumber(p.following)}`,
        `${COLORS.TEXT_MUTED}Historias publicadas:${COLORS.RESET} ${p.publishedStories === undefined ? 'no informado' : p.publishedStories}`,
        `${COLORS.TEXT_DIM}Última consulta: ${new Date(p.fetchedAt).toLocaleString()}${COLORS.RESET}`,
      ];

      if (width >= 68 && p.avatarUrl) {
        const box = { columns: 14, rows: 6 };
        const avatar = presentImage(p.avatarUrl, box, { onReady: this.onImageReady, kind: 'avatar' });
        const startContentRow = contentLines.length;
        const left = avatar.lines.map((line) => `  ${line}`);
        contentLines.push(...composeSideBySide(left, box.columns + 2, infoLines, 2));
        if (avatar.placement) {
          pendingAvatarPlacement = { placement: avatar.placement, contentRow: startContentRow };
        }
        if (avatar.status === 'pending') {
          contentLines.push(`  ${COLORS.TEXT_DIM}Cargando foto de perfil en alta resolución…${COLORS.RESET}`);
        } else if (avatar.sourceWidth && avatar.sourceHeight) {
          contentLines.push(`  ${COLORS.TEXT_DIM}Avatar: ${avatar.sourceWidth}×${avatar.sourceHeight} px${avatar.status === 'unicode' ? ' (Unicode)' : ''}${COLORS.RESET}`);
        }
      } else {
        contentLines.push(...infoLines.map((l) => `  ${l}`));
      }

      if (p.description) {
        contentLines.push('');
        contentLines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MUTED}Descripción:${COLORS.RESET}`);
        for (const line of wrapText(p.description, Math.max(20, width - 8))) {
          contentLines.push(`    ${COLORS.TEXT_MAIN}${line}${COLORS.RESET}`);
        }
      }

      contentLines.push('');
      contentLines.push(`  ${COLORS.TEXT_DIM}Perfil oficial: ${p.profileUrl || `${env.WATTPAD_BASE_URL}/user/${encodeURIComponent(p.username)}`}${COLORS.RESET}`);
      if (p.backgroundUrl) {
        contentLines.push(`  ${COLORS.TEXT_DIM}Fondo de perfil disponible · presiona V para verlo ampliado.${COLORS.RESET}`);
      }
    } else {
      contentLines.push(`  ${COLORS.TEXT_MUTED}No hay datos de perfil que mostrar.${COLORS.RESET}`);
    }

    const hints = [
      ...(this.profile?.avatarUrl && this.onPreviewImage ? ['V Ver imagen'] : []),
      '↑↓ Scroll',
      'R Actualizar',
      'O Abrir perfil',
      'Esc Volver',
    ];
    const footer = FooterComponent.render(hints, width, height);
    const bodyRows = Math.max(1, viewport.frameRows - top.length - footer.length);
    this.scroll.update(contentLines.length, bodyRows);
    const body = contentLines.slice(this.scroll.offset, this.scroll.offset + bodyRows);

    if (pendingAvatarPlacement) {
      const screenRow = bodyStartRow + (pendingAvatarPlacement.contentRow - this.scroll.offset);
      if (
        screenRow >= bodyStartRow &&
        screenRow + pendingAvatarPlacement.placement.heightCells <= bodyStartRow + bodyRows
      ) {
        this.graphics.push({
          ...pendingAvatarPlacement.placement,
          row: screenRow,
          column: 2,
        });
      }
    }

    return composeViewFrame({ width, height, header: top, body, footer, fill: true });
  }

  public getGraphics(): ImagePlacement[] {
    return this.graphics;
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if (event.key === 'escape') {
      this.onBack();
      return;
    }
    if (isScrollKey(event.key)) {
      this.scroll.handleKey(event.key);
      return;
    }
    if (event.key.toLowerCase() === 'r' && !event.ctrl) {
      await this.loadProfile();
      return;
    }
    if ((event.key.toLowerCase() === 'v' || event.key.toLowerCase() === 'p') && !event.ctrl && this.onPreviewImage) {
      if (this.profile && (this.profile.avatarUrl || this.profile.backgroundUrl)) {
        this.onPreviewImage({
          title: `${this.profile.displayName} (@${this.profile.username})`,
          subtitle: this.profile.backgroundUrl ? 'Foto de perfil y fondo oficial de Wattpad' : 'Foto de perfil oficial de Wattpad',
          coverUrl: this.profile.backgroundUrl,
          avatarUrl: this.profile.avatarUrl,
          kind: 'background',
          storyUrl: this.profile.profileUrl,
        });
      }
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
