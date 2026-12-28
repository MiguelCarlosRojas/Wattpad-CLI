import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { StoryMetadata } from '../../../shared/types/story.types';
import { StoryService } from '../story-service';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS, selectionStyle } from '../../../shared/constants/colors.constants';
import { formatDate, formatNumber } from '../../../shared/utils/string-utils';
import { truncate } from '../../../shared/utils/ansi';
import { DataState, dataStateLine } from '../../../shared/constants/data-state.constants';
import { composeViewFrame, resolveViewport, ScrollState } from '../../../platform/terminal/layout/viewport';

type StoryFilter = 'all' | 'published' | 'draft' | 'local' | 'modified';

export class MyStoriesView implements ViewInterface {
  public id = 'my-stories' as const;
  private stories: StoryMetadata[] = [];
  private selectedIndex = 0;
  private filterStatus: StoryFilter = 'all';
  private state: DataState = 'fresh';
  private message = '';
  private loading = false;
  private offset = 0;
  private hasMore = false;
  private fetchedAt = '';
  private scroll = new ScrollState();
  private lastBodyRows = 6;

  private onSelectStory: (story: StoryMetadata) => void;
  private onBack: () => void;

  constructor(onSelectStory: (story: StoryMetadata) => void, onBack: () => void) {
    this.onSelectStory = onSelectStory;
    this.onBack = onBack;
  }

  public async init(): Promise<void> {
    await this.load(0, false);
  }

  private async load(offset: number, append: boolean): Promise<void> {
    this.loading = true;
    this.message = offset === 0 ? 'Consultando publicaciones y manuscritos locales...' : `Cargando publicaciones desde el desplazamiento ${offset}...`;
    const result = await StoryService.getMyStories(offset);
    this.loading = false;
    if (!result.success) {
      this.stories = StoryService.getLocalStories();
      this.state = 'unavailable';
      this.message = `No se pudieron consultar las publicaciones remotas: ${result.error.replace(/\.$/, '')}. Se muestran manuscritos locales.`;
      this.offset = 0;
      this.hasMore = false;
      this.selectedIndex = Math.min(this.selectedIndex, Math.max(0, this.stories.length - 1));
      return;
    }

    if (append) {
      const seen = new Set(this.stories.map((story) => story.wattpadId || story.id));
      for (const story of result.data) {
        const key = story.wattpadId || story.id;
        if (!seen.has(key)) {
          this.stories.push(story);
          seen.add(key);
        }
      }
    } else {
      this.stories = result.data;
    }
    this.offset = offset;
    this.hasMore = Boolean(result.pagination?.hasMore);
    this.fetchedAt = result.fetchedAt;
    this.state = this.stories.length ? 'fresh' : 'empty';
    this.message = this.stories.length
      ? `Publicaciones actualizadas desde Wattpad · ${new Date(result.fetchedAt).toLocaleTimeString()}${result.pagination?.total === undefined ? '' : ` · ${result.pagination.total} publicaciones`}`
      : 'Wattpad respondió correctamente y no devolvió historias publicadas.';
    this.selectedIndex = Math.min(this.selectedIndex, Math.max(0, this.stories.length - 1));
  }

  private getFilteredStories(): StoryMetadata[] {
    if (this.filterStatus === 'all') return this.stories;
    return this.stories.filter((story) => story.status === this.filterStatus);
  }

  private sourceBadge(story: StoryMetadata): string {
    if (story.status === 'local' || story.localOnly) return `${COLORS.INFO}LOCAL${COLORS.RESET}`;
    if (story.status === 'modified') return `${COLORS.ORANGE}MODIFICADA LOCALMENTE${COLORS.RESET}`;
    if (story.status === 'draft') return `${COLORS.WARNING}BORRADOR${COLORS.RESET}`;
    return `${COLORS.SUCCESS}PUBLICADA EN WATTPAD${COLORS.RESET}`;
  }

  public render(width: number, height: number): string[] {
    const viewport = resolveViewport(width, height);
    const { compact } = viewport;
    const top: string[] = [
      ...HeaderComponent.render({ width, connectedUser: SessionManager.getUsername(), height }),
      `  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Mis historias${COLORS.RESET}`,
    ];
    if (this.loading) top.push(`  ${COLORS.ORANGE}Consultando Wattpad...${COLORS.RESET}`);
    else top.push(dataStateLine(this.state, this.message));
    if (!compact) top.push('');

    const filterLabel = {
      all: 'Todas', published: 'Publicadas', draft: 'Borradores', local: 'Locales', modified: 'Modificadas',
    }[this.filterStatus];
    top.push(`  ${COLORS.TEXT_MUTED}Filtro:${COLORS.RESET} ${COLORS.ORANGE}${filterLabel}${COLORS.RESET}  ${COLORS.TEXT_DIM}(Tab alterna)${COLORS.RESET}  ${COLORS.TEXT_DIM}${this.offset + 1}-${this.stories.length} de ${this.hasMore ? 'más' : 'todo'}${COLORS.RESET}`);
    if (!compact) top.push('');

    const content: string[] = [];
    const cardStarts: number[] = [];
    const cardEnds: number[] = [];
    const filtered = this.getFilteredStories();
    this.selectedIndex = Math.min(this.selectedIndex, Math.max(0, filtered.length - 1));
    if (filtered.length === 0) {
      if (this.state === 'unavailable') {
        content.push(`  ${COLORS.WARNING}La consulta remota falló; no se puede confirmar si no hay historias.${COLORS.RESET}`);
      } else {
        content.push(`  ${COLORS.TEXT_MUTED}No hay historias en esta categoría.${COLORS.RESET}`);
        content.push(`  ${COLORS.TEXT_DIM}Usa "Crear historia" para iniciar un manuscrito local.${COLORS.RESET}`);
      }
      content.push('');
    } else {
      const activeStyle = selectionStyle();
      filtered.forEach((story, actualIndex) => {
        cardStarts[actualIndex] = content.length;
        const isSelected = actualIndex === this.selectedIndex;
        if (isSelected) {
          content.push(`  ${activeStyle} ${COLORS.ORANGE}❯${COLORS.RESET}${activeStyle} ${truncate(story.title, Math.max(16, width - 30))} ${COLORS.RESET}  ${this.sourceBadge(story)}`);
        } else {
          content.push(`     ${COLORS.TEXT_MAIN}${truncate(story.title, Math.max(16, width - 30))}${COLORS.RESET}  ${this.sourceBadge(story)}`);
        }
        content.push(`      ${COLORS.TEXT_MUTED}Autor:${COLORS.RESET} ${story.authorDisplayName || story.authorUsername || 'sin dato'} (@${story.authorUsername || 'sin dato'}) · ${COLORS.TEXT_MUTED}Género:${COLORS.RESET} ${story.genre || 'sin dato'}`);
        content.push(`      ${COLORS.TEXT_MUTED}Capítulos:${COLORS.RESET} ${story.totalChapters} · ${COLORS.TEXT_MUTED}Lecturas:${COLORS.RESET} ${formatNumber(story.reads)} · ${COLORS.TEXT_MUTED}Votos:${COLORS.RESET} ${formatNumber(story.votes)} · ${COLORS.TEXT_MUTED}Comentarios:${COLORS.RESET} ${formatNumber(story.comments)}`);
        content.push(`      ${COLORS.TEXT_DIM}ID: ${story.wattpadId || story.id} · Creada: ${story.createdAt ? formatDate(story.createdAt) : 'sin fecha'} · Actualizada: ${story.updatedAt ? formatDate(story.updatedAt) : 'sin fecha'}${COLORS.RESET}`);
        if (story.description) content.push(`      ${COLORS.TEXT_DIM}${truncate(story.description.replace(/\s+/g, ' '), Math.max(16, width - 10))}${COLORS.RESET}`);
        content.push('');
        cardEnds[actualIndex] = content.length;
      });
    }

    const footer = FooterComponent.render(['↑↓ Navegar', 'Enter Administrar', 'R Actualizar', 'M Más', 'Tab Filtro', 'Esc Volver'], width, height);
    const bodyRows = Math.max(1, viewport.frameRows - top.length - footer.length);
    this.lastBodyRows = bodyRows;
    this.scroll.update(content.length, bodyRows);
    if (filtered.length > 0 && cardStarts[this.selectedIndex] !== undefined) {
      const start = cardStarts[this.selectedIndex]!;
      const end = cardEnds[this.selectedIndex]!;
      if (start < this.scroll.offset) this.scroll.scrollTo(start);
      else if (end > this.scroll.offset + bodyRows) this.scroll.scrollTo(end - bodyRows);
    }
    const body = content.slice(this.scroll.offset, this.scroll.offset + bodyRows);
    return composeViewFrame({ width, height, header: top, body, footer, fill: true });
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if (event.key.toLowerCase() === 'r' && !event.ctrl) {
      await this.load(0, false);
      return;
    }
    if (event.key === 'escape') {
      this.onBack();
      return;
    }

    if (event.key === 'tab') {
      const statuses: StoryFilter[] = ['all', 'published', 'draft', 'local', 'modified'];
      const curIdx = statuses.indexOf(this.filterStatus);
      this.filterStatus = statuses[(curIdx + 1) % statuses.length];
      this.selectedIndex = 0;
      return;
    }

    if (event.key.toLowerCase() === 'm' && !event.ctrl) {
      if (!this.hasMore) {
        this.message = 'Wattpad no indicó más publicaciones disponibles.';
        return;
      }
      await this.load(this.offset + 50, true);
      return;
    }

    const filtered = this.getFilteredStories();
    const pageSize = Math.max(1, Math.floor(this.lastBodyRows / 6));
    const move = (delta: number): void => {
      if (filtered.length > 0) this.selectedIndex = Math.max(0, Math.min(filtered.length - 1, this.selectedIndex + delta));
    };

    if (event.key === 'up' || event.key === 'wheel-up') {
      move(event.key === 'wheel-up' ? -3 : -1);
    } else if (event.key === 'down' || event.key === 'wheel-down') {
      move(event.key === 'wheel-down' ? 3 : 1);
    } else if (event.key === 'pageup') {
      move(-pageSize);
    } else if (event.key === 'pagedown') {
      move(pageSize);
    } else if (event.key === 'home') {
      this.selectedIndex = 0;
    } else if (event.key === 'end') {
      this.selectedIndex = Math.max(0, filtered.length - 1);
    } else if (event.key === 'enter') {
      const selected = filtered[this.selectedIndex];
      if (selected) this.onSelectStory(selected);
    }
  }
}
