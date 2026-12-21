import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { StoryMetadata, WattpadStoryDetails, WattpadStoryPart } from '../../../shared/types/story.types';
import { StoryService } from '../../my-stories/story-service';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS } from '../../../shared/constants/colors.constants';
import { formatDate, formatNumber } from '../../../shared/utils/string-utils';
import { truncate } from '../../../shared/utils/ansi';
import { openExternalUrl } from '../../../platform/browser/open-external';
import { WattpadApiClient } from '../../../infrastructure/wattpad/wattpad-api';
import { DataState, dataStateLine } from '../../../shared/constants/data-state.constants';
import { fitLines } from '../../../platform/terminal/layout/terminal-layout';

/**
 * Comentarios y actividad pública.
 *
 * Wattpad retiró los mensajes privados el 6 de mayo de 2024. Esta vista no
 * intenta recuperarlos ni se presenta como un buzón. Muestra los recuentos
 * reales de comentarios disponibles en las publicaciones y capítulos del
 * usuario y abre la página oficial para leer los comentarios.
 */
export class InboxView implements ViewInterface {
  public id = 'inbox' as const;
  private stories: StoryMetadata[] = [];
  private details: WattpadStoryDetails | null = null;
  private selectedStory = 0;
  private selectedChapter = 0;
  private mode: 'stories' | 'chapters' = 'stories';
  private loading = false;
  private state: DataState = 'fresh';
  private message = '';

  constructor(private onBack: () => void) {}

  public async init(): Promise<void> {
    await this.loadStories();
  }

  private async loadStories(): Promise<void> {
    this.loading = true;
    this.message = 'Consultando tus publicaciones en Wattpad...';
    const result = await StoryService.getMyStories();
    this.loading = false;
    if (!result.success) {
      this.stories = StoryService.getLocalStories();
      this.state = 'unavailable';
      this.message = `No se pudieron consultar las publicaciones: ${result.error}`;
      return;
    }
    this.stories = result.data.filter((story) => Boolean(story.wattpadId) && story.status !== 'local');
    if (this.stories.length === 0) {
      this.state = 'empty';
      this.message = 'Wattpad respondió correctamente, pero no devolvió historias publicadas para esta cuenta.';
    } else {
      this.state = 'fresh';
      this.message = `Publicaciones actualizadas desde Wattpad · ${new Date(result.fetchedAt).toLocaleTimeString()}`;
    }
    this.selectedStory = Math.min(this.selectedStory, Math.max(0, this.stories.length - 1));
  }

  private async loadChapters(story: StoryMetadata): Promise<void> {
    if (!story.wattpadId) {
      this.state = 'unavailable';
      this.message = 'Esta historia no tiene un identificador de Wattpad asociado.';
      return;
    }
    this.loading = true;
    this.state = 'partial';
    this.message = 'Consultando capítulos y recuentos de comentarios...';
    const session = SessionManager.getSession();
    const result = await WattpadApiClient.getStoryDetailsResult(story.wattpadId, session);
    this.loading = false;
    if (!result.success) {
      this.state = 'unavailable';
      this.message = `No se pudieron consultar los capítulos: ${result.error}`;
      return;
    }
    this.details = result.data;
    this.mode = 'chapters';
    this.selectedChapter = 0;
    this.state = result.data.parts.length ? 'fresh' : 'empty';
    this.message = result.data.parts.length
      ? `Capítulos actualizados · ${new Date(result.fetchedAt).toLocaleTimeString()}`
      : 'Wattpad devolvió la historia sin capítulos publicados.';
  }

  private openStoryPage(story?: StoryMetadata): void {
    const url = story?.wattpadUrl || this.details?.wattpadUrl;
    if (!url) {
      this.state = 'unavailable';
      this.message = 'No hay un enlace oficial disponible para esta historia.';
      return;
    }
    try {
      openExternalUrl(url);
      this.state = 'browser';
      this.message = 'Historia abierta en el navegador. Los comentarios se leen en la página oficial de Wattpad.';
    } catch (error) {
      this.state = 'unavailable';
      this.message = error instanceof Error ? error.message : 'No se pudo abrir Wattpad.';
    }
  }

  private openChapterPage(story: StoryMetadata, chapter?: WattpadStoryPart): void {
    const url = chapter?.url || story.wattpadUrl;
    if (!url) {
      this.state = 'unavailable';
      this.message = 'Este capítulo no tiene un enlace oficial disponible.';
      return;
    }
    try {
      openExternalUrl(url);
      this.state = 'browser';
      this.message = 'Capítulo abierto en el navegador para consultar sus comentarios públicos.';
    } catch (error) {
      this.state = 'unavailable';
      this.message = error instanceof Error ? error.message : 'No se pudo abrir Wattpad.';
    }
  }

  public render(width: number, height: number): string[] {
    const lines = HeaderComponent.render({ width, connectedUser: SessionManager.getUsername() });
    lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Comentarios y actividad${COLORS.RESET}`);
    lines.push(`  ${COLORS.TEXT_MUTED}Wattpad retiró los mensajes privados el 6 de mayo de 2024. Esta sección no es un buzón de DMs.${COLORS.RESET}`);
    lines.push(`  ${COLORS.TEXT_DIM}Se muestran recuentos públicos reales y se abre el capítulo oficial para leer los comentarios.${COLORS.RESET}`);
    lines.push('');
    lines.push(dataStateLine(this.state, this.message));
    lines.push('');

    if (this.loading) {
      lines.push(`  ${COLORS.ORANGE}Consultando Wattpad...${COLORS.RESET}`);
    } else if (this.mode === 'chapters' && this.details) {
      const story = this.stories[this.selectedStory];
      lines.push(`  ${COLORS.BOLD}${COLORS.ORANGE}${this.details.title}${COLORS.RESET}`);
      lines.push(`  ${COLORS.TEXT_MUTED}Comentarios totales:${COLORS.RESET} ${formatNumber(this.details.comments ?? story?.comments ?? 0)} · ${COLORS.TEXT_MUTED}Capítulos:${COLORS.RESET} ${this.details.parts.length}`);
      lines.push(`  ${COLORS.TEXT_DIM}Los comentarios no se descargan: el recuento y la fecha provienen de Wattpad y el enlace abre el capítulo oficial.${COLORS.RESET}`);
      lines.push('');

      const pageSize = Math.max(1, Math.min(10, height - 18));
      const start = Math.max(0, Math.min(this.selectedChapter - Math.floor(pageSize / 2), this.details.parts.length - pageSize));
      this.details.parts.slice(start, start + pageSize).forEach((part, index) => {
        const actualIndex = start + index;
        const isSelected = actualIndex === this.selectedChapter;
        const pointer = isSelected ? `${COLORS.ORANGE}❯${COLORS.RESET} ` : '  ';
        const titleStyle = isSelected ? `${COLORS.BOLD}${COLORS.ORANGE}` : COLORS.TEXT_MAIN;
        const comments = part.comments === undefined ? 'sin dato de comentarios' : `${formatNumber(part.comments)} comentarios`;
        const updated = part.modifiedAt ? formatDate(part.modifiedAt) : 'sin fecha';
        lines.push(`  ${pointer}${titleStyle}${part.title || `Parte ${actualIndex + 1}`}${COLORS.RESET}`);
        lines.push(`      ${COLORS.TEXT_MUTED}${comments} · ${updated}${COLORS.RESET}`);
        lines.push('');
      });
    } else if (!this.stories.length) {
      lines.push(`  ${COLORS.TEXT_MUTED}${this.state === 'unavailable' ? 'No se puede confirmar la actividad porque la consulta falló.' : 'No hay publicaciones disponibles para mostrar.'}${COLORS.RESET}`);
      lines.push('');
      lines.push(`  ${COLORS.TEXT_DIM}Puedes abrir tus obras en Wattpad para revisar la actividad desde la página oficial.${COLORS.RESET}`);
    } else {
      const pageSize = Math.max(1, Math.min(6, height - 18));
      const start = Math.max(0, Math.min(this.selectedStory - Math.floor(pageSize / 2), this.stories.length - pageSize));
      this.stories.slice(start, start + pageSize).forEach((story, index) => {
        const actualIndex = start + index;
        const isSelected = actualIndex === this.selectedStory;
        const pointer = isSelected ? `${COLORS.ORANGE}❯${COLORS.RESET} ` : '  ';
        const titleStyle = isSelected ? `${COLORS.BOLD}${COLORS.ORANGE}` : COLORS.TEXT_MAIN;
        lines.push(`  ${pointer}${titleStyle}${story.title}${COLORS.RESET}`);
        lines.push(`      ${COLORS.TEXT_MUTED}Comentarios:${COLORS.RESET} ${formatNumber(story.comments)} · ${COLORS.TEXT_MUTED}Capítulos:${COLORS.RESET} ${story.totalChapters} · ${COLORS.TEXT_MUTED}Actualizada:${COLORS.RESET} ${story.updatedAt ? formatDate(story.updatedAt) : 'sin fecha'}`);
        lines.push(`      ${COLORS.TEXT_DIM}${truncate(story.description || 'Sin descripción', width - 10)}${COLORS.RESET}`);
        if (story.coverUrl) lines.push(`      ${COLORS.TEXT_DIM}Portada: ${story.coverUrl}${COLORS.RESET}`);
        lines.push('');
      });
    }

    const footer = FooterComponent.render(this.mode === 'chapters'
      ? ['↑↓ Elegir capítulo', 'Enter Abrir en Wattpad', 'O Abrir historia', 'Esc Volver']
      : ['↑↓ Elegir historia', 'Enter Ver capítulos', 'O Abrir en Wattpad', 'R Actualizar', 'Esc Volver'], width);
    return fitLines([...fitLines(lines, Math.max(5, height - 1 - footer.length)), ...footer], Math.max(8, height - 1));
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if (event.key === 'escape') {
      if (this.mode === 'chapters') {
        this.mode = 'stories';
        this.details = null;
        this.message = 'Selecciona una historia para consultar sus capítulos.';
        this.state = this.stories.length ? 'fresh' : 'empty';
        return;
      }
      this.onBack();
      return;
    }

    if (event.key.toLowerCase() === 'r' && !event.ctrl) {
      if (this.mode === 'chapters') {
        const story = this.stories[this.selectedStory];
        if (story) await this.loadChapters(story);
      } else {
        await this.loadStories();
      }
      return;
    }

    if (this.mode === 'chapters' && this.details) {
      const parts = this.details.parts;
      if ((event.key === 'up' || event.key === 'wheel-up') && parts.length) this.selectedChapter = (this.selectedChapter - 1 + parts.length) % parts.length;
      else if ((event.key === 'down' || event.key === 'wheel-down') && parts.length) this.selectedChapter = (this.selectedChapter + 1) % parts.length;
      else if (event.key === 'enter') {
        const story = this.stories[this.selectedStory];
        if (story) this.openChapterPage(story, parts[this.selectedChapter]);
      } else if (event.key.toLowerCase() === 'o') {
        this.openStoryPage(this.stories[this.selectedStory]);
      }
      return;
    }

    if ((event.key === 'up' || event.key === 'wheel-up') && this.stories.length) this.selectedStory = (this.selectedStory - 1 + this.stories.length) % this.stories.length;
    else if ((event.key === 'down' || event.key === 'wheel-down') && this.stories.length) this.selectedStory = (this.selectedStory + 1) % this.stories.length;
    else if (event.key === 'enter') {
      const story = this.stories[this.selectedStory];
      if (story) await this.loadChapters(story);
    } else if (event.key.toLowerCase() === 'o') {
      this.openStoryPage(this.stories[this.selectedStory]);
    }
  }
}
