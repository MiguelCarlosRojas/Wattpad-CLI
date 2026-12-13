import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { SearchResultItem } from '../../../shared/types/search.types';
import { SearchService } from '../search-service';
import { SearchFiltersPanel } from '../components/search-filters';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS } from '../../../shared/constants/colors.constants';
import { truncate } from '../../../shared/utils/ansi';
import { formatNumber } from '../../../shared/utils/string-utils';
import { ImagePlacement } from '../../../shared/types/image.types';
import { presentImage } from '../../images/image-presenter';
import { composeSideBySide } from '../../../shared/utils/layout';

export class SearchView implements ViewInterface {
  public id = 'search' as const;
  private query = 'fantasía';
  private results: SearchResultItem[] = [];
  private selectedIndex = 0;
  private offset = 0;
  private hasMore = false;
  private isLoading = false;
  private statusMessage = '';
  private showFilters = false;
  private filtersPanel = new SearchFiltersPanel();
  private focusMode: 'input' | 'results' | 'filters' = 'results';
  private graphics: ImagePlacement[] = [];

  private onSelectStory: (story: SearchResultItem) => void;
  private onBack: () => void;
  private onPreview: (story: SearchResultItem) => void;
  private onUpdate: () => void;

  constructor(
    onSelectStory: (story: SearchResultItem) => void,
    onBack: () => void,
    onPreview: (story: SearchResultItem) => void = () => {},
    onUpdate: () => void = () => {},
  ) {
    this.onSelectStory = onSelectStory;
    this.onBack = onBack;
    this.onPreview = onPreview;
    this.onUpdate = onUpdate;
  }

  public async init(): Promise<void> {
    await this.performSearch();
  }

  private async performSearch(offset = this.offset): Promise<void> {
    if (!this.query.trim()) return;
    this.isLoading = true;
    const filters = this.filtersPanel.getFilters(this.query);
    const result = await SearchService.search(filters, offset);
    if (result.success) {
      this.results = result.data;
      this.offset = offset;
      this.hasMore = result.pagination?.hasMore || false;
      this.statusMessage = `Wattpad · página ${Math.floor(offset / 20) + 1}${result.pagination?.total === undefined ? '' : ` · ${result.pagination.total} resultados`} · ${new Date(result.fetchedAt).toLocaleTimeString()}`;
    } else {
      this.results = [];
      this.statusMessage = `Error de Wattpad: ${result.error}`;
    }
    this.selectedIndex = 0;
    this.isLoading = false;
  }

  public render(width: number, height: number): string[] {
    this.graphics = [];
    const lines: string[] = [];
    const user = SessionManager.getUsername();

    lines.push(...HeaderComponent.render({ width, connectedUser: user }));
    lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Buscar novelas en Wattpad${COLORS.RESET}`);
    if (this.statusMessage) lines.push(`  ${COLORS.TEXT_DIM}${this.statusMessage}${COLORS.RESET}`);
    lines.push('');

    // Barra de búsqueda interactiva
    const inputBorder = this.focusMode === 'input' ? COLORS.ORANGE : COLORS.BORDER;
    lines.push(`  ${COLORS.TEXT_MUTED}Buscar:${COLORS.RESET} ${inputBorder}╭──────────────────────────────────────────────╮${COLORS.RESET}`);
    lines.push(`          ${inputBorder}│${COLORS.RESET} ${COLORS.TEXT_MAIN}${this.query}${this.focusMode === 'input' ? '_' : ' '}${' '.repeat(Math.max(0, 44 - this.query.length))}${inputBorder}│${COLORS.RESET}`);
    lines.push(`          ${inputBorder}╰──────────────────────────────────────────────╯${COLORS.RESET}`);
    lines.push('');

    // Panel de filtros (si está visible)
    if (this.showFilters) {
      lines.push(...this.filtersPanel.render(width));
    }

    if (this.isLoading) {
      lines.push(`  ${COLORS.ORANGE}⏳ Buscando en Wattpad...${COLORS.RESET}`);
      lines.push('');
    } else if (this.results.length === 0) {
      lines.push(`  ${COLORS.TEXT_MUTED}${this.statusMessage.startsWith('Error') ? 'La consulta falló; no se puede confirmar que no haya resultados.' : `No se encontraron resultados para "${this.query}". Presiona Tab para ajustar filtros o escribe otro término.`}${COLORS.RESET}`);
      lines.push('');
    } else {
      lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MUTED}Resultados (${this.results.length}):${COLORS.RESET}`);
      lines.push('');

      // Mostrar hasta 5 resultados a la vez
      const pageSize = 5;
      const startIdx = Math.max(0, Math.min(this.selectedIndex - 2, this.results.length - pageSize));
      const visibleItems = this.results.slice(startIdx, startIdx + pageSize);

      // La portada real se muestra en el margen izquierdo del elemento
      // seleccionado. Todos los elementos reservan el mismo margen para que el
      // texto no salte al navegar con las flechas.
      const useThumbnails = width >= 76 && !this.showFilters;
      const gutter = 10;

      visibleItems.forEach((item, idx) => {
        const actualIdx = startIdx + idx;
        const isSelected = actualIdx === this.selectedIndex && this.focusMode === 'results';
        const pointer = isSelected ? `${COLORS.ORANGE}❯${COLORS.RESET} ` : '  ';
        const titleStyle = isSelected ? `${COLORS.BOLD}${COLORS.ORANGE}` : COLORS.TEXT_MAIN;

        const itemLines = [
          `${pointer}${titleStyle}${item.title}${COLORS.RESET}`,
          `    ${COLORS.TEXT_MUTED}Autor:${COLORS.RESET} ${item.authorName} (@${item.authorUsername})   ${COLORS.TEXT_MUTED}Género:${COLORS.RESET} ${item.genre} · ${item.statusLabel}`,
          `    ${COLORS.TEXT_DIM}Lecturas: ${formatNumber(item.reads)} · Votos: ${formatNumber(item.votes)} · Partes: ${item.chaptersCount}${COLORS.RESET}`,
          `    ${COLORS.TEXT_DIM}${truncate(item.description, Math.max(10, width - 18))}${COLORS.RESET}`,
        ];

        if (!useThumbnails) {
          lines.push(...itemLines.map((line) => `  ${line}`), '');
          return;
        }

        if (isSelected && item.coverUrl) {
          const block = presentImage(item.coverUrl, { columns: gutter, rows: 4 }, { onReady: this.onUpdate });
          const blockStart = lines.length;
          const left = block.lines.map((line) => `  ${line}`);
          lines.push(...composeSideBySide(left, gutter + 2, itemLines, 2));
          if (block.placement) {
            this.graphics.push({ ...block.placement, row: blockStart, column: 2 });
          }
        } else {
          const number = String(actualIdx + 1).padStart(2, ' ');
          const left = [`  ${COLORS.TEXT_DIM}${number.padEnd(gutter, ' ')}${COLORS.RESET}`];
          lines.push(...composeSideBySide(left, gutter + 2, itemLines, 2));
        }
        lines.push('');
      });
    }

    const currentLines = lines.length;
    const remaining = Math.max(1, height - currentLines - 4);
    for (let i = 0; i < remaining; i++) {
      lines.push('');
    }

    lines.push(...FooterComponent.render(['↑↓ Navegar', '←→ Página', 'Enter Ver novela', 'V Portada', 'R Actualizar', 'Tab Filtros/Buscar', 'Esc Volver'], width));
    return lines;
  }

  public getGraphics(): ImagePlacement[] {
    return this.graphics;
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if (event.key === 'escape') {
      if (this.showFilters) {
        this.showFilters = false;
        this.focusMode = 'results';
      } else {
        this.onBack();
      }
      return;
    }

    if (event.key.toLowerCase() === 'r' && !event.ctrl && this.focusMode === 'results') {
      await this.performSearch(this.offset);
      return;
    }

    if (event.key === 'tab') {
      if (this.focusMode === 'results') {
        this.focusMode = 'input';
      } else if (this.focusMode === 'input') {
        this.showFilters = true;
        this.focusMode = 'filters';
      } else {
        this.showFilters = false;
        this.focusMode = 'results';
      }
      return;
    }

    if (this.focusMode === 'filters') {
      const handled = this.filtersPanel.handleKey(event.key);
      if (handled) {
        await this.performSearch(0);
      }
      return;
    }

    if (this.focusMode === 'input') {
      if (event.key === 'enter') {
        await this.performSearch(0);
        this.focusMode = 'results';
      } else if (event.key === 'backspace') {
        this.query = this.query.slice(0, -1);
      } else if (event.key.length === 1 && !event.ctrl && !event.alt) {
        this.query += event.key;
      }
      return;
    }

    if (this.focusMode === 'results') {
      if ((event.key.toLowerCase() === 'v' || event.key.toLowerCase() === 'p') && !event.ctrl) {
        const item = this.results[this.selectedIndex];
        if (item) this.onPreview(item);
        return;
      }
      if (event.key === 'up') {
        if (this.results.length > 0) {
          this.selectedIndex = (this.selectedIndex - 1 + this.results.length) % this.results.length;
        }
      } else if (event.key === 'down') {
        if (this.results.length > 0) {
          this.selectedIndex = (this.selectedIndex + 1) % this.results.length;
        }
      } else if (event.key === 'enter') {
        const item = this.results[this.selectedIndex];
        if (item) {
          this.onSelectStory(item);
        }
      } else if (event.key === 'right' && this.hasMore) {
        await this.performSearch(this.offset + 20);
      } else if (event.key === 'left' && this.offset > 0) {
        await this.performSearch(Math.max(0, this.offset - 20));
      }
    }
  }
}
