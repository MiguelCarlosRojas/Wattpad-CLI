import { ViewInterface, KeyPressEvent } from '../../shared/types/navigation.types';
import { HeaderComponent } from '../../platform/terminal/components/header';
import { FooterComponent } from '../../platform/terminal/components/footer';
import { SessionManager } from '../../auth/session/session-manager';
import { COLORS } from '../../shared/constants/colors.constants';
import { ImagePlacement } from '../../shared/types/image.types';
import { presentImage } from './image-presenter';
import { ImageService } from '../../infrastructure/images/image-service';
import { openExternalUrl, openLocalImageFile } from '../../platform/browser/open-external';
import { truncate } from '../../shared/utils/ansi';

export interface ImagePreviewSource {
  title: string;
  subtitle?: string;
  coverUrl?: string;
  avatarUrl?: string;
  storyUrl?: string;
}

/**
 * Vista previa ampliada de una portada real (o del avatar del autor cuando
 * está disponible). Usa el protocolo gráfico detectado y, si no existe,
 * dibuja la imagen con bloques Unicode o permite abrirla en el visor del
 * sistema. Nunca muestra imágenes que no provengan de Wattpad.
 */
export class ImagePreviewView implements ViewInterface {
  public id = 'image-preview' as const;
  private mode: 'cover' | 'avatar';
  private statusMessage = '';
  private graphics: ImagePlacement[] = [];
  private lastBox = { columns: 40, rows: 16 };

  constructor(
    private source: ImagePreviewSource,
    private onBack: () => void,
    private onUpdate: () => void = () => {},
  ) {
    this.mode = source.coverUrl ? 'cover' : 'avatar';
  }

  private currentUrl(): string | undefined {
    return this.mode === 'cover' ? this.source.coverUrl : this.source.avatarUrl;
  }

  private currentLabel(): string {
    return this.mode === 'cover' ? 'Portada de la historia' : 'Fotografía del autor';
  }

  public render(width: number, height: number): string[] {
    this.graphics = [];
    const lines = HeaderComponent.render({ width, connectedUser: SessionManager.getUsername() });
    lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Vista previa de imagen${COLORS.RESET}`);
    lines.push(`  ${COLORS.TEXT_MUTED}${this.currentLabel()}${COLORS.RESET} · ${truncate(this.source.title, Math.max(20, width - 30))}`);
    if (this.source.subtitle) lines.push(`  ${COLORS.TEXT_DIM}${truncate(this.source.subtitle, Math.max(20, width - 6))}${COLORS.RESET}`);
    lines.push('');

    const graphicsInfo = ImageService.getGraphicsInfo();
    const box = {
      columns: Math.max(8, Math.min(64, width - 8)),
      rows: Math.max(4, Math.min(30, height - 12)),
    };
    this.lastBox = box;

    const block = presentImage(this.currentUrl(), box, { onReady: this.onUpdate });
    const blockStart = lines.length;
    lines.push(...block.lines);
    if (block.placement) {
      this.graphics.push({ ...block.placement, row: blockStart, column: 3 });
    }

    lines.push('');
    const protocolLabel = graphicsInfo.supportsInlineImages
      ? `${graphicsInfo.protocol.toUpperCase()}`
      : graphicsInfo.canRenderUnicode ? 'Unicode/ANSI' : 'sin imágenes integradas';
    lines.push(`  ${COLORS.TEXT_DIM}Terminal: ${protocolLabel}${graphicsInfo.isWindowsTerminal ? ' · Windows Terminal' : ''}${COLORS.RESET}`);

    if (block.status === 'pending') {
      lines.push(`  ${COLORS.ORANGE}Cargando imagen real de Wattpad…${COLORS.RESET}`);
    } else if (block.status === 'graphics') {
      lines.push(`  ${COLORS.SUCCESS}${block.message || 'Portada real'}${COLORS.RESET}`);
    } else if (block.status === 'unicode') {
      lines.push(`  ${COLORS.INFO}Vista previa en bloques Unicode (sin protocolo gráfico).${COLORS.RESET}`);
    } else if (block.status === 'empty') {
      lines.push(`  ${COLORS.TEXT_MUTED}${block.message || 'Sin imagen disponible.'}${COLORS.RESET}`);
    } else {
      lines.push(`  ${COLORS.WARNING}${block.message || 'No se pudo preparar la imagen.'}${COLORS.RESET}`);
      lines.push(`  ${COLORS.TEXT_DIM}Puedes abrirla con el visor predeterminado del sistema.${COLORS.RESET}`);
    }

    if (graphicsInfo.protocol === 'unicode' && graphicsInfo.canDecodePixels) {
      lines.push(`  ${COLORS.TEXT_DIM}Este terminal no anuncia SIXEL, Kitty ni iTerm2; se usa el fallback Unicode.${COLORS.RESET}`);
    }
    if (!graphicsInfo.canDecodePixels) {
      lines.push(`  ${COLORS.TEXT_DIM}El runtime de Bun no permite decodificar imágenes; usa el visor del sistema.${COLORS.RESET}`);
    }
    if (this.statusMessage) {
      lines.push('');
      lines.push(`  ${COLORS.INFO}${this.statusMessage}${COLORS.RESET}`);
    }

    while (lines.length < height - 2) lines.push('');
    const actions = ['Esc Volver', 'O Abrir con visor', 'R Reintentar'];
    if (this.source.coverUrl && this.source.avatarUrl) actions.push('A Ver avatar/portada');
    if (this.source.storyUrl) actions.push('W Abrir en Wattpad');
    lines.push(...FooterComponent.render(actions, width));
    return lines;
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
      this.statusMessage = 'Reintentando descarga de la imagen…';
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
          this.statusMessage = 'Historia abierta en el navegador.';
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
      this.statusMessage = 'Descargando la imagen para el visor del sistema…';
      this.onUpdate();
      const result = await ImageService.ensureLocalFile(url, Math.max(this.lastBox.columns * 8, 512));
      if (!result.ok) {
        this.statusMessage = result.error;
        this.onUpdate();
        return;
      }
      try {
        openLocalImageFile(result.path);
        this.statusMessage = 'Imagen abierta con el visor predeterminado del sistema.';
      } catch (error) {
        this.statusMessage = error instanceof Error ? error.message : 'No se pudo abrir la imagen.';
      }
      this.onUpdate();
    }
  }
}
