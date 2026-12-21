import { ViewInterface, KeyPressEvent } from '../../shared/types/navigation.types';
import { HeaderComponent } from '../../platform/terminal/components/header';
import { FooterComponent } from '../../platform/terminal/components/footer';
import { SessionManager } from '../../auth/session/session-manager';
import { COLORS } from '../../shared/constants/colors.constants';
import { ImagePlacement } from '../../shared/types/image.types';
import { presentImage } from './image-presenter';
import { ImageService } from '../../infrastructure/images/image-service';
import { openExternalUrl, openLocalImageFile } from '../../platform/browser/open-external';
import { fitLines } from '../../platform/terminal/layout/terminal-layout';
import { truncate } from '../../shared/utils/ansi';

export interface ImagePreviewSource {
  title: string;
  subtitle?: string;
  coverUrl?: string;
  avatarUrl?: string;
  storyUrl?: string;
}

/**
 * Vista previa ampliada de una imagen real de Wattpad (portada, avatar,
 * fondo de perfil o ilustración de capítulo). Muestra la resolución real
 * devuelta por el servidor y el protocolo de renderizado efectivo.
 */
export class ImagePreviewView implements ViewInterface {
  public id = 'image-preview' as const;
  private mode: 'cover' | 'avatar';
  private statusMessage = '';
  private graphics: ImagePlacement[] = [];
  private lastBox = { columns: 40, rows: 16 };
  private active = true;

  private readonly onImageReady = (): void => {
    if (this.active) this.onUpdate();
  };

  constructor(
    private source: ImagePreviewSource,
    private onBack: () => void,
    private onUpdate: () => void = () => {},
  ) {
    this.mode = source.coverUrl ? 'cover' : 'avatar';
  }

  public onEnter(): void {
    this.active = true;
  }

  public onLeave(): void {
    this.active = false;
    ImageService.unsubscribe(this.onImageReady);
  }

  private currentUrl(): string | undefined {
    return this.mode === 'cover' ? this.source.coverUrl : this.source.avatarUrl;
  }

  private currentLabel(): string {
    return this.mode === 'cover' ? 'Imagen principal' : 'Avatar de perfil';
  }

  public render(width: number, height: number): string[] {
    this.graphics = [];
    const safeHeight = Math.max(12, height);
    const footerHeight = 3;

    const top = [
      ...HeaderComponent.render({ width, connectedUser: SessionManager.getUsername() }),
      `  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Vista previa de imagen${COLORS.RESET}`,
      `  ${COLORS.TEXT_MUTED}${this.currentLabel()}${COLORS.RESET} · ${truncate(this.source.title, Math.max(16, width - 30))}`,
      ...(this.source.subtitle ? [`  ${COLORS.TEXT_DIM}${truncate(this.source.subtitle, Math.max(16, width - 6))}${COLORS.RESET}`] : []),
      '',
    ];

    const bodyStartRow = top.length;
    const bodyHeight = Math.max(6, safeHeight - 1 - bodyStartRow - footerHeight);
    const infoRows = this.statusMessage ? 4 : 3;
    const box = {
      columns: Math.max(8, Math.min(72, width - 8)),
      rows: Math.max(4, Math.min(34, bodyHeight - infoRows)),
    };
    this.lastBox = box;

    const block = presentImage(this.currentUrl(), box, { onReady: this.onImageReady });
    const body: string[] = [...block.lines];

    if (block.placement && bodyStartRow + block.placement.heightCells <= bodyStartRow + bodyHeight) {
      this.graphics.push({ ...block.placement, row: bodyStartRow, column: 3 });
    }

    const graphicsInfo = ImageService.getGraphicsInfo();
    const protocolLabel = graphicsInfo.supportsInlineImages
      ? graphicsInfo.protocol.toUpperCase()
      : graphicsInfo.canRenderUnicode ? 'Unicode/ANSI' : 'sin imágenes integradas';
    const srcRes = block.sourceWidth && block.sourceHeight
      ? ` · origen ${block.sourceWidth}×${block.sourceHeight} px`
      : '';
    const dstRes = block.renderedWidth && block.renderedHeight
      ? ` · terminal ${block.renderedWidth}×${block.renderedHeight} px`
      : '';
    body.push(`  ${COLORS.TEXT_DIM}Protocolo: ${protocolLabel}${graphicsInfo.isWindowsTerminal ? ' (Windows Terminal)' : ''}${srcRes}${dstRes}${COLORS.RESET}`);

    if (block.status === 'pending') {
      body.push(`  ${COLORS.ORANGE}Descargando mejor resolución disponible de Wattpad…${COLORS.RESET}`);
    } else if (block.status === 'graphics') {
      body.push(`  ${COLORS.SUCCESS}${block.message || 'Imagen real de Wattpad'}${COLORS.RESET}`);
    } else if (block.status === 'unicode') {
      body.push(`  ${COLORS.INFO}${block.message || 'Vista previa Unicode'}${COLORS.RESET}`);
    } else if (block.status === 'empty') {
      body.push(`  ${COLORS.TEXT_MUTED}${block.message || 'Sin imagen disponible.'}${COLORS.RESET}`);
    } else {
      body.push(`  ${COLORS.WARNING}${truncate(block.message || 'No se pudo preparar la imagen.', Math.max(20, width - 6))}${COLORS.RESET}`);
    }

    if (this.statusMessage) {
      body.push(`  ${COLORS.INFO}${truncate(this.statusMessage, Math.max(20, width - 6))}${COLORS.RESET}`);
    }

    const actions = ['Esc Volver', 'O Visor del sistema', 'R Reintentar'];
    if (this.source.coverUrl && this.source.avatarUrl) actions.push('A Alternar imagen');
    if (this.source.storyUrl) actions.push('W Abrir en Wattpad');

    const footer = FooterComponent.render(actions, width);
    return fitLines([...top, ...fitLines(body, bodyHeight), ...footer], Math.max(8, safeHeight - 1));
  }

  public getGraphics(): ImagePlacement[] {
    return this.graphics;
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if (event.key === 'escape') {
      this.onBack();
      return;
    }
    if (event.key.toLowerCase() === 'r' && !event.ctrl) {
      const url = this.currentUrl();
      if (url) ImageService.invalidate(url);
      this.statusMessage = 'Reintentando descarga en máxima resolución…';
      this.onUpdate();
      return;
    }
    if (event.key.toLowerCase() === 'a' && !event.ctrl) {
      if (this.source.coverUrl && this.source.avatarUrl) {
        this.mode = this.mode === 'cover' ? 'avatar' : 'cover';
        this.statusMessage = `Mostrando ${this.currentLabel().toLowerCase()}.`;
        this.onUpdate();
      }
      return;
    }
    if (event.key.toLowerCase() === 'w' && !event.ctrl) {
      if (this.source.storyUrl) {
        try {
          openExternalUrl(this.source.storyUrl);
          this.statusMessage = 'Enlace abierto en el navegador.';
        } catch (error) {
          this.statusMessage = error instanceof Error ? error.message : 'No se pudo abrir Wattpad.';
        }
        this.onUpdate();
      }
      return;
    }
    if (event.key.toLowerCase() === 'o' && !event.ctrl) {
      const url = this.currentUrl();
      if (!url) {
        this.statusMessage = 'No hay una imagen asociada que abrir.';
        this.onUpdate();
        return;
      }
      this.statusMessage = 'Descargando imagen para el visor del sistema…';
      this.onUpdate();
      const result = await ImageService.ensureLocalFile(url, Math.max(this.lastBox.columns * 8, 1024));
      if (!result.ok) {
        this.statusMessage = result.error;
        this.onUpdate();
        return;
      }
      try {
        openLocalImageFile(result.path);
        const dims = result.width && result.height ? ` (${result.width}×${result.height} px)` : '';
        this.statusMessage = `Imagen abierta con el visor del sistema${dims}.`;
      } catch (error) {
        this.statusMessage = error instanceof Error ? error.message : 'No se pudo abrir la imagen.';
      }
      this.onUpdate();
    }
  }
}
