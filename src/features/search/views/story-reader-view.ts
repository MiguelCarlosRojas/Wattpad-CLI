import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { WattpadStoryDetails, WattpadStoryPart } from '../../../shared/types/story.types';
import { StoryDetailsService } from '../story-details-service';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS, selectionStyle } from '../../../shared/constants/colors.constants';
import { ImagePlacement } from '../../../shared/types/image.types';
import { presentImage } from '../../images/image-presenter';
import { ImageService } from '../../../infrastructure/images/image-service';
import { isWattpadImageUrl } from '../../../infrastructure/images/image-source';
import { fitLines } from '../../../platform/terminal/layout/terminal-layout';
import { truncate, wrapText } from '../../../shared/utils/ansi';

export type ChapterBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; url: string; width?: number; height?: number; alt?: string };

function decodeHtmlEntities(source: string): string {
  return source
    .replace(/&#(\d+);/g, (_m, n: string) => {
      const code = Number(n);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => {
      const code = parseInt(n, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function htmlFragmentToText(fragment: string): string {
  return decodeHtmlEntities(
    fragment
      .replace(/<\s*br\s*\/?\s*>/gi, '\n')
      .replace(/<\/(?:p|div|li|blockquote|h[1-6])\s*>/gi, '\n\n')
      .replace(/<[^>]*>/g, ''),
  )
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
    .replace(/\r/g, '')
    .replace(/\n{3,}/g, '\n\n');
}

function extractAttr(tag: string, name: string): string | undefined {
  const regex = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`, 'i');
  const match = regex.exec(tag);
  if (!match) return undefined;
  return decodeHtmlEntities(match[1] ?? match[2] ?? match[3] ?? '').trim() || undefined;
}

/**
 * Convierte el HTML seguro de un capítulo de Wattpad en bloques ordenados de
 * texto e imágenes reales, respetando el orden original del capítulo.
 * Descarta scripts/estilos y cualquier imagen fuera de los dominios de Wattpad.
 */
export function parseChapterBlocks(source: string): ChapterBlock[] {
  const cleaned = source
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '');

  const blocks: ChapterBlock[] = [];
  const imgRegex = /<img\b[^>]*>/gi;
  let lastIndex = 0;
  let lastImageUrl = '';
  let match: RegExpExecArray | null;

  const pushText = (raw: string): void => {
    const text = htmlFragmentToText(raw).trim();
    if (text) blocks.push({ type: 'text', text });
  };

  while ((match = imgRegex.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      pushText(cleaned.slice(lastIndex, match.index));
    }

    const tag = match[0];
    const src = extractAttr(tag, 'src') || extractAttr(tag, 'data-src') || extractAttr(tag, 'data-original');
    if (src && isWattpadImageUrl(src) && src !== lastImageUrl) {
      const widthRaw = Number(extractAttr(tag, 'data-original-width') || extractAttr(tag, 'width'));
      const heightRaw = Number(extractAttr(tag, 'data-original-height') || extractAttr(tag, 'height'));
      const alt = extractAttr(tag, 'alt');
      blocks.push({
        type: 'image',
        url: src,
        width: Number.isFinite(widthRaw) && widthRaw > 0 ? Math.round(widthRaw) : undefined,
        height: Number.isFinite(heightRaw) && heightRaw > 0 ? Math.round(heightRaw) : undefined,
        alt,
      });
      lastImageUrl = src;
    }

    lastIndex = imgRegex.lastIndex;
  }

  if (lastIndex < cleaned.length) {
    pushText(cleaned.slice(lastIndex));
  }

  return blocks;
}

/** Compatibilidad: devuelve únicamente el texto plano del capítulo. */
export function extractChapterPlainText(source: string): string {
  return parseChapterBlocks(source)
    .filter((block): block is Extract<ChapterBlock, { type: 'text' }> => block.type === 'text')
    .map((block) => block.text)
    .join('\n\n');
}

interface ReaderDocumentLine {
  text: string;
  placement?: Omit<ImagePlacement, 'row' | 'column'>;
  placementRowOffset?: number;
}

export interface ChapterImagePreviewPayload {
  title: string;
  subtitle?: string;
  coverUrl: string;
}

export class StoryReaderView implements ViewInterface {
  public id = 'story-reader' as const;
  private details: WattpadStoryDetails | null = null;
  private selectedIndex = 0;

  // Estado único y consistente de la parte abierta
  private currentPartIndex = -1;
  private currentPart: WattpadStoryPart | null = null;
  private chapterBlocks: ChapterBlock[] = [];
  private scrollOffset = 0;
  private maxScroll = 0;
  private lastViewportRows = 12;

  private loading = false;
  private errorMessage = '';
  private statusMessage = '';
  private active = true;
  private requestSeq = 0;
  private graphics: ImagePlacement[] = [];

  private readonly onImageReady = (): void => {
    if (this.active) this.onUpdate();
  };

  constructor(
    private storyId: string,
    private fallbackTitle: string,
    private onBack: () => void,
    private onUpdate: () => void = () => {},
    private onPreviewImage?: (payload: ChapterImagePreviewPayload) => void,
    private initialPartId?: string,
  ) {}

  public async init(): Promise<void> {
    this.active = true;
    await this.loadDetails();
    if (this.initialPartId && this.details) {
      const idx = this.details.parts.findIndex((part) => part.id === this.initialPartId);
      if (idx >= 0) {
        this.selectedIndex = idx;
        await this.loadPartByIndex(idx);
      }
    }
  }

  public onEnter(): void {
    this.active = true;
  }

  public onLeave(): void {
    this.active = false;
    ImageService.unsubscribe(this.onImageReady);
  }

  public getState(): {
    storyId: string;
    currentPartIndex: number;
    currentPartId: string | null;
    currentPartTitle: string | null;
    totalParts: number;
    scrollOffset: number;
    loading: boolean;
    errorMessage: string;
    blocks: ChapterBlock[];
  } {
    return {
      storyId: this.storyId,
      currentPartIndex: this.currentPartIndex,
      currentPartId: this.currentPart?.id ?? null,
      currentPartTitle: this.currentPart?.title ?? null,
      totalParts: this.details?.parts.length ?? 0,
      scrollOffset: this.scrollOffset,
      loading: this.loading,
      errorMessage: this.errorMessage,
      blocks: this.chapterBlocks,
    };
  }

  private async loadDetails(): Promise<void> {
    const seq = ++this.requestSeq;
    this.loading = true;
    this.errorMessage = '';
    this.statusMessage = 'Consultando partes en Wattpad…';
    const result = await StoryDetailsService.getDetails(this.storyId);
    if (!this.active || seq !== this.requestSeq) return;
    this.loading = false;
    if (!result.success) {
      this.details = null;
      this.errorMessage = result.error;
      this.statusMessage = `No se pudieron actualizar los detalles: ${result.error}`;
      return;
    }
    this.details = result.data;
    this.selectedIndex = Math.min(this.selectedIndex, Math.max(0, this.details.parts.length - 1));
    this.statusMessage = `${this.details.parts.length} partes disponibles · ${new Date(result.fetchedAt).toLocaleTimeString()}`;
  }

  /**
   * Carga una parte real de la historia por índice y su ID real de Wattpad.
   * Protege contra respuestas asíncronas obsoletas mediante `requestSeq`.
   */
  public async loadPartByIndex(index: number): Promise<void> {
    const parts = this.details?.parts ?? [];
    if (parts.length === 0) return;

    if (index < 0) {
      this.statusMessage = `Estás en la primera parte (1 de ${parts.length}).`;
      return;
    }
    if (index >= parts.length) {
      this.statusMessage = `Estás en la última parte (${parts.length} de ${parts.length}).`;
      return;
    }

    const part = parts[index]!;
    const seq = ++this.requestSeq;
    this.loading = true;
    this.errorMessage = '';
    this.statusMessage = `Cargando parte ${index + 1} de ${parts.length}: ${part.title || part.id}…`;
    this.onUpdate();

    const result = await StoryDetailsService.getChapterText(part.id, 0);
    if (!this.active || seq !== this.requestSeq) return;

    this.loading = false;
    if (!result.success) {
      this.errorMessage = result.error;
      this.statusMessage = `No se pudo cargar la parte ${index + 1}: ${result.error}`;
      return;
    }

    const blocks = parseChapterBlocks(result.data);
    if (blocks.length === 0) {
      this.errorMessage = 'Wattpad devolvió esta parte vacía.';
      this.statusMessage = `La parte ${index + 1} (${part.title || part.id}) no contiene texto ni imágenes.`;
      return;
    }

    // Actualización atómica: título, ID, índice, bloques y scroll siempre pertenecen a la misma parte.
    this.currentPartIndex = index;
    this.currentPart = part;
    this.selectedIndex = index;
    this.chapterBlocks = blocks;
    this.scrollOffset = 0;
    this.errorMessage = '';

    const imageCount = blocks.filter((b) => b.type === 'image').length;
    const imgSuffix = imageCount > 0 ? ` · ${imageCount} imagen${imageCount === 1 ? '' : 'es'}` : '';
    this.statusMessage = `Parte ${index + 1} de ${parts.length}${imgSuffix} · ${new Date(result.fetchedAt).toLocaleTimeString()}`;
  }

  public async nextPart(): Promise<void> {
    if (!this.currentPart) return;
    await this.loadPartByIndex(this.currentPartIndex + 1);
  }

  public async previousPart(): Promise<void> {
    if (!this.currentPart) return;
    await this.loadPartByIndex(this.currentPartIndex - 1);
  }

  public scrollBy(delta: number): void {
    const next = Math.max(0, Math.min(this.maxScroll, this.scrollOffset + delta));
    this.scrollOffset = next;
  }

  private buildDocumentLines(width: number, maxImageRows: number): ReaderDocumentLine[] {
    const contentWidth = Math.max(20, width - 6);
    const out: ReaderDocumentLine[] = [];
    let imageIndex = 0;

    for (const block of this.chapterBlocks) {
      if (block.type === 'text') {
        const wrapped = wrapText(block.text, contentWidth);
        for (const line of wrapped) {
          out.push({ text: `  ${COLORS.TEXT_MAIN}${line}${COLORS.RESET}` });
        }
        out.push({ text: '' });
      } else {
        imageIndex += 1;
        const boxCols = Math.max(12, Math.min(56, contentWidth - 4));
        const desiredRows = block.width && block.height
          ? Math.round((boxCols * (block.height / block.width)) / 2)
          : 10;
        const boxRows = Math.max(4, Math.min(maxImageRows, desiredRows));
        const presented = presentImage(block.url, { columns: boxCols, rows: boxRows }, { onReady: this.onImageReady });

        const realDims = presented.sourceWidth && presented.sourceHeight
          ? `${presented.sourceWidth}×${presented.sourceHeight} px`
          : block.width && block.height
            ? `${block.width}×${block.height} px`
            : '';
        const altLabel = block.alt ? ` · ${truncate(block.alt, 28)}` : '';
        const caption = `Imagen ${imageIndex}${altLabel}${realDims ? ` · ${realDims}` : ''}`;

        out.push({ text: `  ${COLORS.INFO}▸ ${caption}${COLORS.RESET}` });

        const imageStartLine = out.length;
        for (let r = 0; r < presented.lines.length; r++) {
          out.push({
            text: `  ${presented.lines[r]}`,
            placement: r === 0 ? presented.placement : undefined,
            placementRowOffset: r === 0 ? imageStartLine : undefined,
          });
        }

        if (presented.status === 'pending') {
          out.push({ text: `  ${COLORS.TEXT_DIM}Descargando imagen real de Wattpad…${COLORS.RESET}` });
        } else if (presented.status === 'error') {
          out.push({ text: `  ${COLORS.WARNING}No se pudo mostrar la imagen: ${truncate(presented.message || 'error', contentWidth - 32)}${COLORS.RESET}` });
        } else if (presented.status === 'unicode') {
          out.push({ text: `  ${COLORS.TEXT_DIM}Vista Unicode · V para abrir vista previa ampliada.${COLORS.RESET}` });
        }

        out.push({ text: '' });
      }
    }

    return out;
  }

  public render(width: number, height: number): string[] {
    this.graphics = [];
    const safeHeight = Math.max(12, height);
    const footerHeight = 3;
    const header = HeaderComponent.render({ width, connectedUser: SessionManager.getUsername() });
    const title = this.details?.title || this.fallbackTitle;
    const top: string[] = [
      ...header,
      `  ${COLORS.BOLD}${COLORS.ORANGE}${truncate(title, Math.max(16, width - 6))}${COLORS.RESET}`,
    ];

    if (this.currentPart && this.details) {
      const partLabel = this.currentPart.title || `Parte ${this.currentPartIndex + 1}`;
      const progress = `Parte ${this.currentPartIndex + 1} de ${this.details.parts.length}`;
      top.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}${truncate(partLabel, Math.max(14, width - 22))}${COLORS.RESET}  ${COLORS.TEXT_MUTED}· ${progress}${COLORS.RESET}`);
    }
    if (this.statusMessage) {
      const statusColor = this.errorMessage ? COLORS.WARNING : COLORS.TEXT_DIM;
      top.push(`  ${statusColor}${truncate(this.statusMessage, Math.max(16, width - 6))}${COLORS.RESET}`);
    }
    top.push('');

    const bodyStartRow = top.length;
    const bodyHeight = Math.max(3, safeHeight - 1 - bodyStartRow - footerHeight);
    this.lastViewportRows = bodyHeight;

    const body: string[] = [];

    if (this.loading) {
      body.push(`  ${COLORS.ORANGE}Consultando Wattpad…${COLORS.RESET}`);
    } else if (!this.details) {
      body.push(`  ${COLORS.WARNING}Los capítulos no están disponibles porque falló la consulta de detalles.${COLORS.RESET}`);
      if (this.errorMessage) body.push(`  ${COLORS.TEXT_MUTED}${truncate(this.errorMessage, Math.max(16, width - 6))}${COLORS.RESET}`);
    } else if (this.currentPart) {
      const maxImageRows = Math.max(4, Math.min(12, bodyHeight - 2));
      const docLines = this.buildDocumentLines(width, maxImageRows);
      this.maxScroll = Math.max(0, docLines.length - bodyHeight);
      if (this.scrollOffset > this.maxScroll) this.scrollOffset = this.maxScroll;

      const slice = docLines.slice(this.scrollOffset, this.scrollOffset + bodyHeight);
      for (let i = 0; i < slice.length; i++) {
        const docLine = slice[i]!;
        body.push(docLine.text);
        if (docLine.placement && docLine.placementRowOffset !== undefined) {
          const screenRow = bodyStartRow + i;
          // Solo emitir la imagen si entra completamente en el área visible del lector.
          if (screenRow >= bodyStartRow && screenRow + docLine.placement.heightCells <= bodyStartRow + bodyHeight) {
            this.graphics.push({
              ...docLine.placement,
              row: screenRow,
              column: 2,
            });
          }
        }
      }
    } else if (this.details.parts.length === 0) {
      body.push(`  ${COLORS.TEXT_MUTED}Wattpad no devolvió capítulos para esta historia.${COLORS.RESET}`);
    } else {
      body.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Capítulos (${this.details.parts.length})${COLORS.RESET}`);
      body.push('');
      const listHeight = Math.max(1, bodyHeight - 2);
      const start = Math.max(0, Math.min(this.selectedIndex - Math.floor(listHeight / 2), this.details.parts.length - listHeight));
      const activeStyle = selectionStyle();
      this.details.parts.slice(start, start + listHeight).forEach((part, index) => {
        const actualIndex = start + index;
        const label = truncate(part.title || `Parte ${actualIndex + 1}`, Math.max(16, width - 16));
        if (actualIndex === this.selectedIndex) {
          body.push(`  ${activeStyle} ${COLORS.ORANGE}❯${COLORS.RESET}${activeStyle} ${String(actualIndex + 1).padStart(2, ' ')}. ${label} ${COLORS.RESET}`);
        } else {
          body.push(`     ${COLORS.TEXT_MUTED}${String(actualIndex + 1).padStart(2, ' ')}. ${label}${COLORS.RESET}`);
        }
      });
    }

    const paddedBody = fitLines(body, bodyHeight);
    const hasImages = this.currentPart && this.chapterBlocks.some((b) => b.type === 'image');
    const scrollInfo = this.currentPart && this.maxScroll > 0
      ? `${Math.round(((this.scrollOffset + bodyHeight) / Math.max(1, this.maxScroll + bodyHeight)) * 100)}%`
      : '';
    const footerHints = this.currentPart
      ? [
        '↑↓ Desplazar',
        '← Anterior',
        '→ Siguiente',
        ...(hasImages && this.onPreviewImage ? ['V Imagen'] : []),
        ...(scrollInfo ? [`[${scrollInfo}]`] : []),
        'R Recargar',
        'Esc Capítulos',
      ]
      : ['↑↓ Elegir', 'Enter Leer', 'R Actualizar', 'Esc Volver'];

    const footer = FooterComponent.render(footerHints, width);
    return fitLines([...top, ...paddedBody, ...footer], Math.max(8, safeHeight - 1));
  }

  public getGraphics(): ImagePlacement[] {
    return this.graphics;
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if (event.key === 'escape') {
      if (this.currentPart) {
        this.requestSeq += 1;
        this.currentPart = null;
        this.currentPartIndex = -1;
        this.chapterBlocks = [];
        this.scrollOffset = 0;
        this.maxScroll = 0;
        this.errorMessage = '';
        this.statusMessage = this.details ? `${this.details.parts.length} partes disponibles.` : '';
        ImageService.unsubscribe(this.onImageReady);
      } else {
        this.onBack();
      }
      return;
    }

    if (event.key.toLowerCase() === 'r' && !event.ctrl) {
      if (this.currentPart) await this.loadPartByIndex(this.currentPartIndex);
      else await this.loadDetails();
      return;
    }

    if (this.currentPart) {
      if (event.key === 'down') {
        this.scrollBy(1);
      } else if (event.key === 'up') {
        this.scrollBy(-1);
      } else if (event.key === 'wheel-down') {
        this.scrollBy(3);
      } else if (event.key === 'wheel-up') {
        this.scrollBy(-3);
      } else if (event.key === 'pagedown' || event.key === ' ') {
        this.scrollBy(Math.max(3, this.lastViewportRows - 2));
      } else if (event.key === 'pageup') {
        this.scrollBy(-Math.max(3, this.lastViewportRows - 2));
      } else if (event.key === 'home') {
        this.scrollOffset = 0;
      } else if (event.key === 'end') {
        this.scrollOffset = this.maxScroll;
      } else if (event.key === 'right') {
        await this.nextPart();
      } else if (event.key === 'left') {
        await this.previousPart();
      } else if ((event.key.toLowerCase() === 'v' || event.key.toLowerCase() === 'p') && !event.ctrl && this.onPreviewImage) {
        const firstImage = this.chapterBlocks.find((b): b is Extract<ChapterBlock, { type: 'image' }> => b.type === 'image');
        if (firstImage) {
          this.onPreviewImage({
            title: this.currentPart.title || this.fallbackTitle,
            subtitle: `Imagen del capítulo · ${this.details?.title || this.fallbackTitle}`,
            coverUrl: firstImage.url,
          });
        }
      }
      return;
    }

    const parts = this.details?.parts || [];
    if ((event.key === 'up' || event.key === 'wheel-up') && parts.length) {
      this.selectedIndex = (this.selectedIndex - 1 + parts.length) % parts.length;
    } else if ((event.key === 'down' || event.key === 'wheel-down') && parts.length) {
      this.selectedIndex = (this.selectedIndex + 1) % parts.length;
    } else if (event.key === 'enter' && parts[this.selectedIndex]) {
      await this.loadPartByIndex(this.selectedIndex);
    }
  }
}
