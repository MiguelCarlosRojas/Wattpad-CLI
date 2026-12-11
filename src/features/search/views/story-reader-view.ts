import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { WattpadStoryDetails, WattpadStoryPart } from '../../../shared/types/story.types';
import { StoryDetailsService } from '../story-details-service';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS } from '../../../shared/constants/colors.constants';

function plainText(source: string): string {
  return source
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\/(?:p|div|li|blockquote|h[1-6])\s*>/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
    .replace(/\r/g, '')
    .trim();
}

function wrapLine(line: string, width: number): string[] {
  const limit = Math.max(20, width - 8);
  const output: string[] = [];
  let remaining = line;
  while (remaining.length > limit) {
    let cut = remaining.lastIndexOf(' ', limit);
    if (cut < 1) cut = limit;
    output.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut).trimStart();
  }
  output.push(remaining);
  return output;
}

export class StoryReaderView implements ViewInterface {
  public id = 'story-reader' as const;
  private details: WattpadStoryDetails | null = null;
  private selectedIndex = 0;
  private currentPart: WattpadStoryPart | null = null;
  private chapterPage = 0;
  private chapterText = '';
  private loading = false;
  private statusMessage = '';

  constructor(private storyId: string, private fallbackTitle: string, private onBack: () => void) {}

  public async init(): Promise<void> { await this.loadDetails(); }

  private async loadDetails(): Promise<void> {
    this.loading = true;
    const result = await StoryDetailsService.getDetails(this.storyId);
    this.loading = false;
    if (!result.success) {
      this.details = null;
      this.statusMessage = `No se pudieron actualizar los detalles: ${result.error}`;
      return;
    }
    this.details = result.data;
    this.selectedIndex = Math.min(this.selectedIndex, Math.max(0, this.details.parts.length - 1));
    this.statusMessage = `Detalles obtenidos de Wattpad · ${new Date(result.fetchedAt).toLocaleTimeString()}`;
  }

  private async loadChapterPage(part: WattpadStoryPart, page: number): Promise<void> {
    this.loading = true;
    this.statusMessage = 'Consultando capítulo en Wattpad...';
    const result = await StoryDetailsService.getChapterText(part.id, page);
    this.loading = false;
    if (!result.success) {
      this.statusMessage = `No se pudo recuperar el capítulo: ${result.error}`;
      return;
    }
    if (!result.data.trim()) {
      this.statusMessage = page === 0 ? 'Wattpad devolvió el capítulo vacío.' : 'No hay más páginas de contenido.';
      return;
    }
    this.currentPart = part;
    this.chapterPage = page;
    this.chapterText = plainText(result.data);
    this.statusMessage = `Contenido obtenido de Wattpad · ${new Date(result.fetchedAt).toLocaleTimeString()}`;
  }

  public render(width: number, height: number): string[] {
    const lines: string[] = [];
    lines.push(...HeaderComponent.render({ width, connectedUser: SessionManager.getUsername() }));
    lines.push(`  ${COLORS.BOLD}${COLORS.ORANGE}${this.details?.title || this.fallbackTitle}${COLORS.RESET}`);
    if (this.statusMessage) lines.push(`  ${COLORS.TEXT_DIM}${this.statusMessage}${COLORS.RESET}`);
    lines.push('');

    if (this.loading) {
      lines.push(`  ${COLORS.ORANGE}Consultando Wattpad...${COLORS.RESET}`);
    } else if (!this.details) {
      lines.push(`  ${COLORS.WARNING}Los capítulos no están disponibles porque falló la consulta de detalles.${COLORS.RESET}`);
    } else if (this.currentPart) {
      lines.push(`  ${COLORS.BOLD}Capítulo ${this.currentPart.title || this.currentPart.id} · página ${this.chapterPage + 1}${COLORS.RESET}`);
      lines.push('');
      const visibleHeight = Math.max(1, height - lines.length - 5);
      const bodyLines = this.chapterText.split('\n').flatMap((line) => wrapLine(line, width));
      lines.push(...bodyLines.slice(0, visibleHeight).map((line) => `  ${COLORS.TEXT_MAIN}${line}${COLORS.RESET}`));
    } else if (this.details.parts.length === 0) {
      lines.push(`  ${COLORS.TEXT_MUTED}Wattpad no devolvió capítulos para esta historia.${COLORS.RESET}`);
    } else {
      lines.push(`  ${COLORS.BOLD}Capítulos (${this.details.parts.length})${COLORS.RESET}`);
      lines.push('');
      const pageSize = Math.max(1, Math.min(12, height - lines.length - 5));
      const start = Math.max(0, Math.min(this.selectedIndex - Math.floor(pageSize / 2), this.details.parts.length - pageSize));
      this.details.parts.slice(start, start + pageSize).forEach((part, index) => {
        const actualIndex = start + index;
        const marker = actualIndex === this.selectedIndex ? `${COLORS.ORANGE}❯${COLORS.RESET} ` : '  ';
        lines.push(`  ${marker}${COLORS.TEXT_MAIN}${part.title || `Parte ${actualIndex + 1}`}${COLORS.RESET}`);
      });
    }

    while (lines.length < height - 2) lines.push('');
    lines.push(...FooterComponent.render(this.currentPart
      ? ['← Página anterior', '→ Página siguiente', 'R Actualizar', 'Esc Capítulos']
      : ['↑↓ Elegir capítulo', 'Enter Leer', 'R Actualizar', 'Esc Volver'], width));
    return lines;
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if (event.key === 'escape') {
      if (this.currentPart) {
        this.currentPart = null;
        this.chapterText = '';
        this.statusMessage = '';
      } else this.onBack();
      return;
    }
    if (event.key.toLowerCase() === 'r' && !event.ctrl) {
      if (this.currentPart) await this.loadChapterPage(this.currentPart, this.chapterPage);
      else await this.loadDetails();
      return;
    }
    if (this.currentPart) {
      if (event.key === 'right') await this.loadChapterPage(this.currentPart, this.chapterPage + 1);
      else if (event.key === 'left' && this.chapterPage > 0) await this.loadChapterPage(this.currentPart, this.chapterPage - 1);
      return;
    }
    const parts = this.details?.parts || [];
    if (event.key === 'up' && parts.length) this.selectedIndex = (this.selectedIndex - 1 + parts.length) % parts.length;
    else if (event.key === 'down' && parts.length) this.selectedIndex = (this.selectedIndex + 1) % parts.length;
    else if (event.key === 'enter' && parts[this.selectedIndex]) await this.loadChapterPage(parts[this.selectedIndex], 0);
  }
}
