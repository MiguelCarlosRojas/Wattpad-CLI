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
import { fitLines } from '../../../platform/terminal/layout/terminal-layout';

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
    const lines: string[] = [];
    lines.push(...HeaderComponent.render({ width, connectedUser: SessionManager.getUsername() }));
    lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Mis historias${COLORS.RESET}`);
    lines.push('');
    if (this.loading) lines.push(`  ${COLORS.ORANGE}Consultando Wattpad...${COLORS.RESET}`);
    else lines.push(dataStateLine(this.state, this.message));
    lines.push('');

    const filterLabel = {
      all: 'Todas', published: 'Publicadas', draft: 'Borradores', local: 'Locales', modified: 'Modificadas',
    }[this.filterStatus];
    lines.push(`  ${COLORS.TEXT_MUTED}Filtro:${COLORS.RESET} ${COLORS.ORANGE}${filterLabel}${COLORS.RESET}  ${COLORS.TEXT_DIM}(Tab alterna)${COLORS.RESET}  ${COLORS.TEXT_DIM}${this.offset + 1}-${this.stories.length} de ${this.hasMore ? 'más' : 'todo'}${COLORS.RESET}`);
    lines.push('');

    const filtered = this.getFilteredStories();
    if (filtered.length === 0) {
      if (this.state === 'unavailable') {
        lines.push(`  ${COLORS.WARNING}La consulta remota falló; no se puede confirmar si no hay historias.${COLORS.RESET}`);
      } else {
        lines.push(`  ${COLORS.TEXT_MUTED}No hay historias en esta categoría.${COLORS.RESET}`);
        lines.push(`  ${COLORS.TEXT_DIM}Usa "Crear historia" para iniciar un manuscrito local.${COLORS.RESET}`);
      }
      lines.push('');
    } else {
      const pageSize = Math.max(1, Math.min(4, Math.floor(Math.max(6, height - 16) / 6)));
      const start = Math.max(0, Math.min(this.selectedIndex - Math.floor(pageSize / 2), filtered.length - pageSize));
      const activeStyle = selectionStyle();
      filtered.slice(start, start + pageSize).forEach((story, index) => {
        const actualIndex = start + index;
        const isSelected = actualIndex === this.selectedIndex;
        if (isSelected) {
          lines.push(`  ${activeStyle} ${COLORS.ORANGE}❯${COLORS.RESET}${activeStyle} ${truncate(story.title, Math.max(16, width - 30))} ${COLORS.RESET}  ${this.sourceBadge(story)}`);
        } else {
          lines.push(`     ${COLORS.TEXT_MAIN}${truncate(story.title, Math.max(16, width - 30))}${COLORS.RESET}  ${this.sourceBadge(story)}`);
        }
        lines.push(`      ${COLORS.TEXT_MUTED}Autor:${COLORS.RESET} ${story.authorDisplayName || story.authorUsername || 'sin dato'} (@${story.authorUsername || 'sin dato'}) · ${COLORS.TEXT_MUTED}Género:${COLORS.RESET} ${story.genre || 'sin dato'}`);
        lines.push(`      ${COLORS.TEXT_MUTED}Capítulos:${COLORS.RESET} ${story.totalChapters} · ${COLORS.TEXT_MUTED}Lecturas:${COLORS.RESET} ${formatNumber(story.reads)} · ${COLORS.TEXT_MUTED}Votos:${COLORS.RESET} ${formatNumber(story.votes)} · ${COLORS.TEXT_MUTED}Comentarios:${COLORS.RESET} ${formatNumber(story.comments)}`);
        lines.push(`      ${COLORS.TEXT_DIM}ID: ${story.wattpadId || story.id} · Creada: ${story.createdAt ? formatDate(story.createdAt) : 'sin fecha'} · Actualizada: ${story.updatedAt ? formatDate(story.updatedAt) : 'sin fecha'}${COLORS.RESET}`);
        if (story.description) lines.push(`      ${COLORS.TEXT_DIM}${truncate(story.description.replace(/\s+/g, ' '), Math.max(16, width - 10))}${COLORS.RESET}`);
        lines.push('');
      });
    }

    const footer = FooterComponent.render(['↑↓ Navegar', 'Enter Administrar', 'R Actualizar', 'M Cargar más', 'Tab Filtro', 'Esc Volver'], width);
    return fitLines([...fitLines(lines, Math.max(5, height - 1 - footer.length)), ...footer], Math.max(8, height - 1));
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

    if (event.key === 'up' || event.key === 'wheel-up') {
      if (filtered.length > 0) this.selectedIndex = (this.selectedIndex - 1 + filtered.length) % filtered.length;
    } else if (event.key === 'down' || event.key === 'wheel-down') {
      if (filtered.length > 0) this.selectedIndex = (this.selectedIndex + 1) % filtered.length;
    } else if (event.key === 'enter') {
      const selected = filtered[this.selectedIndex];
      if (selected) this.onSelectStory(selected);
    }
  }
}
