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
import { composeViewFrame, resolveViewport, ScrollState } from '../../../platform/terminal/layout/viewport';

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
  private storiesScroll = new ScrollState();
  private chaptersScroll = new ScrollState();
  private lastBodyRows = 6;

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
    const viewport = resolveViewport(width, height);
    const { compact } = viewport;
    const top: string[] = [
      ...HeaderComponent.render({ width, connectedUser: SessionManager.getUsername(), height }),
      `  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Comentarios y actividad${COLORS.RESET}`,
      `  ${COLORS.TEXT_MUTED}Wattpad retiró los mensajes privados el 6 de mayo de 2024. Esta sección no es un buzón de DMs.${COLORS.RESET}`,
    ];
    if (!compact) top.push(`  ${COLORS.TEXT_DIM}Se muestran recuentos públicos reales y se abre el capítulo oficial para leer los comentarios.${COLORS.RESET}`);
    top.push('');
    top.push(dataStateLine(this.state, truncate(this.message, Math.max(16, width - 6))));
    if (!compact) top.push('');

    const content: string[] = [];
    const cardStarts: number[] = [];
    const cardEnds: number[] = [];

    if (this.loading) {
      content.push(`  ${COLORS.ORANGE}Consultando Wattpad...${COLORS.RESET}`);
    } else if (this.mode === 'chapters' && this.details) {
      const story = this.stories[this.selectedStory];
      content.push(`  ${COLORS.BOLD}${COLORS.ORANGE}${truncate(this.details.title, Math.max(12, width - 8))}${COLORS.RESET}`);
      content.push(`  ${COLORS.TEXT_MUTED}Comentarios totales:${COLORS.RESET} ${formatNumber(this.details.comments ?? story?.comments ?? 0)} · ${COLORS.TEXT_MUTED}Capítulos:${COLORS.RESET} ${this.details.parts.length}`);
      content.push(`  ${COLORS.TEXT_DIM}Los comentarios no se descargan: el recuento y la fecha provienen de Wattpad y el enlace abre el capítulo oficial.${COLORS.RESET}`);
      content.push('');

      this.details.parts.forEach((part, actualIndex) => {
        cardStarts[actualIndex] = content.length;
        const isSelected = actualIndex === this.selectedChapter;
        const pointer = isSelected ? `${COLORS.ORANGE}❯${COLORS.RESET} ` : '  ';
        const titleStyle = isSelected ? `${COLORS.BOLD}${COLORS.ORANGE}` : COLORS.TEXT_MAIN;
        const comments = part.comments === undefined ? 'sin dato de comentarios' : `${formatNumber(part.comments)} comentarios`;
        const updated = part.modifiedAt ? formatDate(part.modifiedAt) : 'sin fecha';
        content.push(`  ${pointer}${titleStyle}${truncate(part.title || `Parte ${actualIndex + 1}`, Math.max(12, width - 12))}${COLORS.RESET}`);
        content.push(`      ${COLORS.TEXT_MUTED}${comments} · ${updated}${COLORS.RESET}`);
        content.push('');
        cardEnds[actualIndex] = content.length;
      });
    } else if (!this.stories.length) {
      content.push(`  ${COLORS.TEXT_MUTED}${this.state === 'unavailable' ? 'No se puede confirmar la actividad porque la consulta falló.' : 'No hay publicaciones disponibles para mostrar.'}${COLORS.RESET}`);
      content.push('');
      content.push(`  ${COLORS.TEXT_DIM}Puedes abrir tus obras en Wattpad para revisar la actividad desde la página oficial.${COLORS.RESET}`);
    } else {
      this.stories.forEach((story, actualIndex) => {
        cardStarts[actualIndex] = content.length;
        const isSelected = actualIndex === this.selectedStory;
        const pointer = isSelected ? `${COLORS.ORANGE}❯${COLORS.RESET} ` : '  ';
        const titleStyle = isSelected ? `${COLORS.BOLD}${COLORS.ORANGE}` : COLORS.TEXT_MAIN;
        content.push(`  ${pointer}${titleStyle}${truncate(story.title, Math.max(12, width - 8))}${COLORS.RESET}`);
        content.push(`      ${COLORS.TEXT_MUTED}Comentarios:${COLORS.RESET} ${formatNumber(story.comments)} · ${COLORS.TEXT_MUTED}Capítulos:${COLORS.RESET} ${story.totalChapters} · ${COLORS.TEXT_MUTED}Actualizada:${COLORS.RESET} ${story.updatedAt ? formatDate(story.updatedAt) : 'sin fecha'}`);
        content.push(`      ${COLORS.TEXT_DIM}${truncate(story.description || 'Sin descripción', Math.max(12, width - 10))}${COLORS.RESET}`);
        if (story.coverUrl) content.push(`      ${COLORS.TEXT_DIM}Portada: ${truncate(story.coverUrl, Math.max(12, width - 20))}${COLORS.RESET}`);
        content.push('');
        cardEnds[actualIndex] = content.length;
      });
    }

    const footer = FooterComponent.render(this.mode === 'chapters'
      ? ['↑↓ Elegir capítulo', 'PgUp/PgDn', 'Enter Abrir en Wattpad', 'O Abrir historia', 'Esc Volver']
      : ['↑↓ Elegir historia', 'PgUp/PgDn', 'Enter Ver capítulos', 'O Abrir en Wattpad', 'R Actualizar', 'Esc Volver'], width, height);
    const bodyRows = Math.max(1, viewport.frameRows - top.length - footer.length);
    this.lastBodyRows = bodyRows;

    const activeScroll = this.mode === 'chapters' ? this.chaptersScroll : this.storiesScroll;
    activeScroll.update(content.length, bodyRows);
    const selectedIndex = this.mode === 'chapters' ? this.selectedChapter : this.selectedStory;
    if (cardStarts[selectedIndex] !== undefined) {
      const start = cardStarts[selectedIndex]!;
      const end = cardEnds[selectedIndex]!;
      if (start < activeScroll.offset) activeScroll.scrollTo(start);
      else if (end > activeScroll.offset + bodyRows) activeScroll.scrollTo(end - bodyRows);
    }
    const body = content.slice(activeScroll.offset, activeScroll.offset + bodyRows);
    return composeViewFrame({ width, height, header: top, body, footer, fill: true });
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

    const moveItem = (current: number, total: number, eventKey: string, page: number): number => {
      if (total <= 0) return current;
      if (eventKey === 'up' || eventKey === 'wheel-up') {
        const delta = eventKey === 'wheel-up' ? 3 : 1;
        return (current - delta + total * 10) % total;
      }
      if (eventKey === 'down' || eventKey === 'wheel-down') {
        return (current + (eventKey === 'wheel-down' ? 3 : 1)) % total;
      }
      if (eventKey === 'pageup') return Math.max(0, current - page);
      if (eventKey === 'pagedown') return Math.min(total - 1, current + page);
      if (eventKey === 'home') return 0;
      if (eventKey === 'end') return total - 1;
      return current;
    };
    const scrollKey = ['up', 'down', 'wheel-up', 'wheel-down', 'pageup', 'pagedown', 'home', 'end'].includes(event.key);
    const page = Math.max(1, Math.floor(this.lastBodyRows / 4) - 1);

    if (this.mode === 'chapters' && this.details) {
      const parts = this.details.parts;
      if (scrollKey && parts.length) {
        this.selectedChapter = moveItem(this.selectedChapter, parts.length, event.key, page);
      } else if (event.key === 'enter') {
        const story = this.stories[this.selectedStory];
        if (story) this.openChapterPage(story, parts[this.selectedChapter]);
      } else if (event.key.toLowerCase() === 'o') {
        this.openStoryPage(this.stories[this.selectedStory]);
      }
      return;
    }

    if (scrollKey && this.stories.length) {
      this.selectedStory = moveItem(this.selectedStory, this.stories.length, event.key, page);
    } else if (event.key === 'enter') {
      const story = this.stories[this.selectedStory];
      if (story) await this.loadChapters(story);
    } else if (event.key.toLowerCase() === 'o') {
      this.openStoryPage(this.stories[this.selectedStory]);
    }
  }
}
