import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { SearchResultItem } from '../../../shared/types/search.types';
import { SearchService } from '../search-service';
import { SearchFiltersPanel } from '../components/search-filters';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS, selectionStyle } from '../../../shared/constants/colors.constants';
import { truncate } from '../../../shared/utils/ansi';
import { formatNumber } from '../../../shared/utils/string-utils';
import { ImagePlacement } from '../../../shared/types/image.types';
import { presentImage } from '../../images/image-presenter';
import { ImageService } from '../../../infrastructure/images/image-service';
import { composeSideBySide } from '../../../shared/utils/layout';
import { fitLines } from '../../../platform/terminal/layout/terminal-layout';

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
  private active = true;
  private searchSeq = 0;

  private readonly onImageReady = (): void => {
    if (this.active) this.onUpdate();
  };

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
    this.active = true;
    await this.performSearch();
  }

  public onEnter(): void {
    this.active = true;
  }

  public onLeave(): void {
    this.active = false;
    ImageService.unsubscribe(this.onImageReady);
  }

  private async performSearch(offset = this.offset): Promise<void> {
    if (!this.query.trim()) return;
    const seq = ++this.searchSeq;
    this.isLoading = true;
    const filters = this.filtersPanel.getFilters(this.query);
    const result = await SearchService.search(filters, offset);
    if (!this.active || seq !== this.searchSeq) return;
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
    const safeHeight = Math.max(12, height);
    const footerHeight = 3;
    const user = SessionManager.getUsername();

    const top: string[] = [
      ...HeaderComponent.render({ width, connectedUser: user }),
      `  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Buscar novelas en Wattpad${COLORS.RESET}`,
      ...(this.statusMessage ? [`  ${COLORS.TEXT_DIM}${truncate(this.statusMessage, Math.max(16, width - 6))}${COLORS.RESET}`] : []),
    ];

    // Barra de búsqueda interactiva
    const boxWidth = Math.max(20, Math.min(48, width - 14));
    const inputBorder = this.focusMode === 'input' ? COLORS.ORANGE : COLORS.BORDER;
    const shownQuery = truncate(this.query, boxWidth - 3);
    const padCount = Math.max(0, boxWidth - 2 - shownQuery.length - 1);
    top.push(`  ${COLORS.TEXT_MUTED}Buscar:${COLORS.RESET} ${inputBorder}╭${'─'.repeat(boxWidth - 1)}╮${COLORS.RESET}`);
    top.push(`          ${inputBorder}│${COLORS.RESET} ${COLORS.TEXT_MAIN}${shownQuery}${this.focusMode === 'input' ? '_' : ' '}${' '.repeat(padCount)}${inputBorder}│${COLORS.RESET}`);
    top.push(`          ${inputBorder}╰${'─'.repeat(boxWidth - 1)}╯${COLORS.RESET}`);

    if (this.showFilters) {
      top.push(...this.filtersPanel.render(width));
    }

    const bodyStartRow = top.length;
    const bodyHeight = Math.max(3, safeHeight - 1 - bodyStartRow - footerHeight);
    const body: string[] = [];

    if (this.isLoading) {
      body.push(`  ${COLORS.ORANGE}Buscando en Wattpad…${COLORS.RESET}`);
    } else if (this.results.length === 0) {
      body.push(`  ${COLORS.TEXT_MUTED}${this.statusMessage.startsWith('Error') ? 'La consulta falló; no se puede confirmar que no haya resultados.' : `No se encontraron resultados para "${this.query}". Presiona Tab para ajustar filtros o escribe otro término.`}${COLORS.RESET}`);
    } else {
      body.push(`  ${COLORS.BOLD}${COLORS.TEXT_MUTED}Resultados (${this.selectedIndex + 1}/${this.results.length}):${COLORS.RESET}`);
      const itemBlockHeight = 5; // 4 líneas + 1 en blanco
      const availForItems = Math.max(itemBlockHeight, bodyHeight - 1);
      const pageSize = Math.max(1, Math.min(6, Math.floor(availForItems / itemBlockHeight)));
      const startIdx = Math.max(0, Math.min(this.selectedIndex - Math.floor(pageSize / 2), this.results.length - pageSize));
      const visibleItems = this.results.slice(startIdx, startIdx + pageSize);

      const useThumbnails = width >= 76 && !this.showFilters;
      const gutter = 10;
      const activeStyle = selectionStyle();
      const textBudget = Math.max(12, width - (useThumbnails ? gutter + 10 : 8));

      visibleItems.forEach((item, idx) => {
        const actualIdx = startIdx + idx;
        const isSelected = actualIdx === this.selectedIndex && this.focusMode === 'results';

        const titleLine = isSelected
          ? `${activeStyle} ${COLORS.ORANGE}❯${COLORS.RESET}${activeStyle} ${truncate(item.title, textBudget)} ${COLORS.RESET}`
          : `   ${COLORS.TEXT_MAIN}${truncate(item.title, textBudget)}${COLORS.RESET}`;

        const itemLines = [
          titleLine,
          `     ${COLORS.TEXT_MUTED}Autor:${COLORS.RESET} ${truncate(`${item.authorName} (@${item.authorUsername})`, Math.max(10, textBudget - 36))}   ${COLORS.TEXT_MUTED}Estado:${COLORS.RESET} ${item.statusLabel}`,
          `     ${COLORS.TEXT_DIM}Lecturas: ${formatNumber(item.reads)} · Votos: ${formatNumber(item.votes)} · Partes: ${item.chaptersCount}${COLORS.RESET}`,
          `     ${COLORS.TEXT_DIM}${truncate(item.description.replace(/\s+/g, ' '), Math.max(10, textBudget - 3))}${COLORS.RESET}`,
        ];

        const blockStart = bodyStartRow + body.length;
        if (!useThumbnails) {
          body.push(...itemLines.map((line) => `  ${line}`), '');
          return;
        }

        if (isSelected && item.coverUrl) {
          const block = presentImage(item.coverUrl, { columns: gutter, rows: 4 }, { onReady: this.onImageReady });
          const left = block.lines.map((line) => `  ${line}`);
          body.push(...composeSideBySide(left, gutter + 2, itemLines, 2));
          if (block.placement && blockStart + block.placement.heightCells <= bodyStartRow + bodyHeight) {
            this.graphics.push({ ...block.placement, row: blockStart, column: 2 });
          }
        } else {
          const number = String(actualIdx + 1).padStart(2, ' ');
          const left = [`  ${COLORS.TEXT_DIM}${number.padEnd(gutter, ' ')}${COLORS.RESET}`];
          body.push(...composeSideBySide(left, gutter + 2, itemLines, 2));
        }
        body.push('');
      });
    }

    const footer = FooterComponent.render(['↑↓ Navegar', '←→ Página', 'Enter Ver', 'V Portada', 'R Actualizar', 'Tab Buscar/Filtros', 'Esc Volver'], width);
    return fitLines([...top, ...fitLines(body, bodyHeight), ...footer], Math.max(8, safeHeight - 1));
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
      } else if (event.key.length === 1 && !event.ctrl && !event.alt && !event.mouse) {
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
      if (event.key === 'up' || event.key === 'wheel-up') {
        if (this.results.length > 0) {
          this.selectedIndex = (this.selectedIndex - 1 + this.results.length) % this.results.length;
        }
      } else if (event.key === 'down' || event.key === 'wheel-down') {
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
