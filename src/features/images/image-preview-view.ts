import { ViewInterface, KeyPressEvent } from '../../shared/types/navigation.types';
import { HeaderComponent } from '../../platform/terminal/components/header';
import { FooterComponent } from '../../platform/terminal/components/footer';
import { SessionManager } from '../../auth/session/session-manager';
import { COLORS } from '../../shared/constants/colors.constants';
import { ImagePlacement } from '../../shared/types/image.types';
import { presentImage } from './image-presenter';
import { ImageService, ImageKind } from '../../infrastructure/images/image-service';
import { openExternalUrl, openLocalImageFile } from '../../platform/browser/open-external';
import { composeViewFrame, resolveViewport, ScrollState } from '../../platform/terminal/layout/viewport';
import { truncate } from '../../shared/utils/ansi';

export interface ImagePreviewSource {
  title: string;
  subtitle?: string;
  coverUrl?: string;
  avatarUrl?: string;
  storyUrl?: string;
  /** Tipo real de la imagen principal (portada, fondo de perfil, ilustración de capítulo...). */
  kind?: ImageKind;
}

/**
 * Vista previa ampliada de una imagen real de Wattpad (portada, avatar,
 * fondo de perfil o ilustración de capítulo). Muestra la resolución real
 * devuelta por el servidor, el protocolo efectivo y el diagnóstico completo
 * del pipeline (decoder, algoritmo, geometría de celda, colores y calidad).
 */
export class ImagePreviewView implements ViewInterface {
  public id = 'image-preview' as const;
  private mode: 'cover' | 'avatar';
  private statusMessage = '';
  private graphics: ImagePlacement[] = [];
  private lastBox = { columns: 40, rows: 16 };
  private active = true;
  private scroll = new ScrollState();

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

  private currentKind(): ImageKind {
    if (this.mode === 'avatar') return 'avatar';
    const kind = this.source.kind;
    return !kind || kind === 'avatar' || kind === 'unknown' ? 'cover' : kind;
  }

  public render(width: number, height: number): string[] {
    this.graphics = [];
    const viewport = resolveViewport(width, height);
    const { compact } = viewport;

    const top: string[] = [
      ...HeaderComponent.render({ width, connectedUser: SessionManager.getUsername(), height }),
      `  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Vista previa de imagen${COLORS.RESET} ${COLORS.TEXT_MUTED}· ${this.currentLabel()}${COLORS.RESET} · ${truncate(this.source.title, Math.max(12, width - 34))}`,
    ];
    if (!compact && this.source.subtitle) {
      top.push(`  ${COLORS.TEXT_DIM}${truncate(this.source.subtitle, Math.max(16, width - 6))}${COLORS.RESET}`);
    }

    const actions = ['↑↓ Scroll', 'Esc Volver', 'O Visor del sistema', 'R Reintentar'];
    if (this.source.coverUrl && this.source.avatarUrl) actions.push('A Alternar imagen');
    if (this.source.storyUrl) actions.push('W Abrir en Wattpad');
    const footer = FooterComponent.render(actions, width, height);
    const bodyRows = Math.max(1, viewport.frameRows - top.length - footer.length);

    const innerWidth = Math.max(16, width - 6);
    const diagShare = bodyRows >= 14 ? Math.max(4, Math.floor(bodyRows * 0.65)) : bodyRows >= 8 ? bodyRows - 4 : Math.max(2, bodyRows - 2);
    const boxRows = Math.max(2, Math.min(32, diagShare));
    const maxColumns = Math.max(8, Math.min(72, width - 8));
    const box = {
      columns: maxColumns,
      rows: boxRows,
    };
    this.lastBox = box;

    const block = presentImage(this.currentUrl(), box, { onReady: this.onImageReady, kind: this.currentKind() });
    const imageLines = block.lines.slice(0, boxRows);
    while (imageLines.length < boxRows) imageLines.push(' '.repeat(box.columns));

    const bodyStartRow = top.length;
    const placementRows = Math.min(boxRows, block.placement?.heightCells ?? 0);
    if (block.placement && placementRows > 0 && bodyStartRow + placementRows <= bodyStartRow + bodyRows) {
      this.graphics.push({
        ...block.placement,
        heightCells: placementRows,
        row: bodyStartRow,
        column: 3,
      });
    }

    const graphicsInfo = ImageService.getGraphicsInfo();
    const protocolLabel = graphicsInfo.supportsInlineImages
      ? graphicsInfo.protocol.toUpperCase()
      : graphicsInfo.canRenderUnicode ? 'Unicode/ANSI (fallback)' : 'sin imágenes integradas';
    const diag: string[] = [];
    const srcRes = block.sourceWidth && block.sourceHeight ? `${block.sourceWidth}×${block.sourceHeight} px` : 'no declarada';
    const dstRes = block.renderedWidth && block.renderedHeight ? `${block.renderedWidth}×${block.renderedHeight} px` : 'no disponible';
    diag.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Diagnóstico de imagen${COLORS.RESET}`);
    diag.push(`  ${COLORS.TEXT_DIM}Protocolo: ${protocolLabel}${graphicsInfo.isWindowsTerminal ? ' (Windows Terminal)' : ''} · Fuente: ${graphicsInfo.source}${COLORS.RESET}`);
    diag.push(`  ${COLORS.TEXT_DIM}Origen: ${srcRes}${block.imageFormat ? ` · formato ${block.imageFormat.toUpperCase()}` : ''}${block.decoder ? ` · decoder ${block.decoder}` : ''}${COLORS.RESET}`);
    diag.push(`  ${COLORS.TEXT_DIM}Renderizado: ${dstRes}${block.fromCache !== undefined ? ` · ${block.fromCache ? 'caché local' : 'descarga de red'}` : ''}${COLORS.RESET}`);
    if (block.cellWidthPx && block.cellHeightPx) {
      diag.push(`  ${COLORS.TEXT_DIM}Celda: ${block.cellWidthPx}×${block.cellHeightPx} px (${block.cellGeometrySource || 'estimada'})${COLORS.RESET}`);
    }
    if (block.algorithm || block.colors !== undefined || block.quality) {
      const parts: string[] = [];
      if (block.algorithm) parts.push(`algoritmo ${block.algorithm}`);
      if (block.colors !== undefined) parts.push(`colores ${block.colors}`);
      if (block.quality) parts.push(`calidad ${block.quality}`);
      diag.push(`  ${COLORS.TEXT_DIM}Pipeline: ${parts.join(' · ')}${COLORS.RESET}`);
    }
    if (block.limitations) {
      diag.push(`  ${COLORS.TEXT_DIM}Limitaciones: ${block.limitations}${COLORS.RESET}`);
    }
    if (block.status === 'pending') {
      diag.push(`  ${COLORS.ORANGE}Descargando mejor resolución disponible de Wattpad…${COLORS.RESET}`);
    } else if (block.status === 'graphics') {
      diag.push(`  ${COLORS.SUCCESS}${block.message || 'Imagen real de Wattpad'}${COLORS.RESET}`);
    } else if (block.status === 'unicode') {
      diag.push(`  ${COLORS.INFO}${block.message || 'Vista previa Unicode (fallback, no imagen nativa)'}${COLORS.RESET}`);
    } else if (block.status === 'empty') {
      diag.push(`  ${COLORS.TEXT_MUTED}${block.message || 'Sin imagen disponible.'}${COLORS.RESET}`);
    } else {
      diag.push(`  ${COLORS.WARNING}${truncate(block.message || 'No se pudo preparar la imagen.', Math.max(20, width - 6))}${COLORS.RESET}`);
    }
    if (this.statusMessage) {
      diag.push(`  ${COLORS.INFO}${truncate(this.statusMessage, Math.max(20, width - 6))}${COLORS.RESET}`);
    }

    const diagRows = Math.max(0, bodyRows - imageLines.length);
    const visibleDiag: string[] = [];
    if (diagRows > 0) {
      this.scroll.update(diag.length, diagRows);
      const start = Math.max(0, this.scroll.offset);
      visibleDiag.push(...diag.slice(start, start + diagRows));
      while (visibleDiag.length < diagRows) visibleDiag.push('');
    } else {
      this.scroll.update(0, 1);
    }

    const body = [...imageLines, ...visibleDiag].slice(0, bodyRows);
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
    if (event.key.toLowerCase() === 'r' && !event.ctrl) {
      const url = this.currentUrl();
      if (url) ImageService.invalidate(url);
      this.statusMessage = 'Reintentando descarga en máxima resolución…';
      this.scroll.reset();
      this.onUpdate();
      return;
    }
    if (event.key.toLowerCase() === 'a' && !event.ctrl) {
      if (this.source.coverUrl && this.source.avatarUrl) {
        this.mode = this.mode === 'cover' ? 'avatar' : 'cover';
        this.statusMessage = `Mostrando ${this.currentLabel().toLowerCase()}.`;
        this.scroll.reset();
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
      return;
    }
    this.scroll.handleKey(event.key);
  }
}
