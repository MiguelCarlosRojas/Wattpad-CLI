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
import { composeViewFrame, resolveViewport, selectionWindow } from '../../../platform/terminal/layout/viewport';

/**
 * Búsqueda de novelas con panel avanzado de filtros.
 *
 * Los selectores del panel solo modifican un borrador: la búsqueda se lanza al
 * pulsar Aplicar/Enter sobre el panel o al confirmar la consulta. Las
 * peticiones obsoletas se cancelan con AbortController. Los filtros que no
 * están confirmados en el servidor se aplican a la página recibida y la
 * interfaz lo indica explícitamente.
 */
export class SearchView implements ViewInterface {
  public id = 'search' as const;
  private query = 'fantasía';
  private results: SearchResultItem[] = [];
  private selectedIndex = 0;
  private offset = 0;
  private hasMore = false;
  private totalResults: number | undefined;
  private isLoading = false;
  private errorMessage = '';
  private statusMessage = '';
  private showFilters = false;
  private filtersPanel = new SearchFiltersPanel();
  private focusMode: 'input' | 'results' | 'filters' = 'results';
  private graphics: ImagePlacement[] = [];
  private active = true;
  private searchSeq = 0;
  private abortController: AbortController | null = null;
  private lastPageSize = 4;
  private lastFrameRows = 1;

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
    await this.performSearch(0);
  }

  public onEnter(): void {
    this.active = true;
  }

  public onLeave(): void {
    this.active = false;
    this.cancelPendingRequest();
    ImageService.unsubscribe(this.onImageReady);
  }

  private cancelPendingRequest(): void {
    this.abortController?.abort();
    this.abortController = null;
  }

  private async performSearch(offset = 0): Promise<void> {
    if (!this.query.trim()) {
      this.results = [];
      this.errorMessage = '';
      this.statusMessage = 'Escribe un término de búsqueda para consultar Wattpad.';
      return;
    }
    this.cancelPendingRequest();
    const controller = new AbortController();
    this.abortController = controller;
    const seq = ++this.searchSeq;
    this.isLoading = true;
    this.errorMessage = '';
    this.statusMessage = 'Buscando en Wattpad…';
    this.onUpdate();

    const filters = this.filtersPanel.getFilters(this.query);
    const result = await SearchService.search(filters, offset, { signal: controller.signal });
    if (!this.active || seq !== this.searchSeq || controller.signal.aborted) return;

    this.abortController = null;
    this.isLoading = false;
    if (result.success) {
      this.results = result.data;
      this.offset = offset;
      this.hasMore = result.pagination?.hasMore || false;
      this.totalResults = result.pagination?.total;
      this.selectedIndex = 0;
      this.errorMessage = '';
      const page = Math.floor(offset / 20) + 1;
      this.statusMessage = `Wattpad · página ${page}${this.totalResults === undefined ? '' : ` · ${this.totalResults} resultados del servidor`} · ${new Date(result.fetchedAt).toLocaleTimeString()}`;
    } else {
      this.results = [];
      this.selectedIndex = 0;
      this.hasMore = false;
      this.totalResults = undefined;
      this.errorMessage = `Error de Wattpad: ${result.error}`;
      this.statusMessage = '';
    }
    this.onUpdate();
  }

  private setFocus(next: 'input' | 'results' | 'filters'): void {
    this.focusMode = next;
    if (next === 'filters') {
      if (!this.showFilters) this.filtersPanel.open();
      this.showFilters = true;
    } else if (next === 'results') {
      this.showFilters = false;
    }
  }

  private moveSelection(delta: number): void {
    const count = this.results.length;
    if (count === 0) return;
    this.selectedIndex = Math.max(0, Math.min(count - 1, this.selectedIndex + delta));
  }

  private selectedItem(): SearchResultItem | undefined {
    return this.results[this.selectedIndex];
  }

  public render(width: number, height: number): string[] {
    this.graphics = [];
    const viewport = resolveViewport(width, height);
    this.lastFrameRows = viewport.frameRows;
    const compact = viewport.compact;
    const user = SessionManager.getUsername();
    const header = HeaderComponent.render({ width, connectedUser: user, height });
    const footerHints = this.focusMode === 'filters'
      ? ['↑↓ Navegar', '←→ Cambiar', 'Enter Aplicar/Editar', 'C Eliminar', 'Esc Cancelar']
      : this.focusMode === 'input'
        ? ['Escribir consulta', 'Enter Buscar', 'Tab Filtros', 'Esc Volver']
        : ['↑↓ Navegar', '←→ Página', 'Enter Ver', 'V Portada', 'R Actualizar', 'Tab Buscar/Filtros', 'Esc Volver'];
    const footer = FooterComponent.render(footerHints, width, height);

    const frame: string[] = [];
    const top: string[] = [...header];
    const inputBorder = this.focusMode === 'input' ? COLORS.ORANGE : COLORS.BORDER;

    if (compact) {
      const queryShown = truncate(this.query, Math.max(8, width - 20));
      top.push(`  ${COLORS.TEXT_MUTED}Buscar:${COLORS.RESET} ${inputBorder}${queryShown}${this.focusMode === 'input' ? '_' : ''}${COLORS.RESET}  ${COLORS.TEXT_DIM}Tab filtros${COLORS.RESET}`);
    } else {
      top.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Buscar novelas en Wattpad${COLORS.RESET}`);
      const boxWidth = Math.max(20, Math.min(48, width - 14));
      const shownQuery = truncate(this.query, boxWidth - 3);
      const padCount = Math.max(0, boxWidth - 2 - shownQuery.length - 1);
      top.push(`  ${COLORS.TEXT_MUTED}Buscar:${COLORS.RESET} ${inputBorder}╭${'─'.repeat(boxWidth - 1)}╮${COLORS.RESET}`);
      top.push(`          ${inputBorder}│${COLORS.RESET} ${COLORS.TEXT_MAIN}${shownQuery}${this.focusMode === 'input' ? '_' : ' '}${' '.repeat(padCount)}${inputBorder}│${COLORS.RESET}`);
      top.push(`          ${inputBorder}╰${'─'.repeat(boxWidth - 1)}╯${COLORS.RESET}`);
    }

    const activeFilters = this.filtersPanel.describeActive();
    const summary = activeFilters.length > 0 ? `Filtros: ${activeFilters.join(' · ')}` : 'Filtros: sin filtros activos (solo consulta)';
    if (!compact || activeFilters.length > 0) {
      top.push(`  ${COLORS.TEXT_DIM}${truncate(summary, Math.max(10, width - 6))}${COLORS.RESET}`);
    }
    const statusText = this.errorMessage || this.statusMessage;
    if (statusText) {
      const color = this.errorMessage ? COLORS.WARNING : this.isLoading ? COLORS.ORANGE : COLORS.TEXT_DIM;
      top.push(`  ${color}${truncate(statusText, Math.max(10, width - 6))}${COLORS.RESET}`);
    }

    const reserved = top.length + footer.length;
    const bodyRows = Math.max(1, viewport.frameRows - reserved);

    if (this.showFilters) {
      const panelLines = this.filtersPanel.render(width, bodyRows);
      frame.push(...top, ...panelLines, ...footer);
      return composeViewFrame({ width, height, header: [], body: frame, footer: [], fill: true });
    }

    const body: string[] = [];
    if (this.isLoading && this.results.length === 0) {
      body.push(`  ${COLORS.ORANGE}Buscando en Wattpad…${COLORS.RESET}`);
    } else if (this.errorMessage) {
      body.push(`  ${COLORS.WARNING}${truncate(this.errorMessage, Math.max(16, width - 6))}${COLORS.RESET}`);
      body.push(`  ${COLORS.TEXT_MUTED}La consulta falló; no se puede confirmar que no haya resultados. R reintenta o Tab cambia los filtros.${COLORS.RESET}`);
    } else if (this.results.length === 0) {
      const msg = this.query.trim()
        ? `No se encontraron resultados para "${this.query}" con los filtros actuales.`
        : 'Escribe un término y pulsa Enter para buscar.';
      body.push(`  ${COLORS.TEXT_MUTED}${truncate(msg, Math.max(16, width - 6))}${COLORS.RESET}`);
      body.push(`  ${COLORS.TEXT_DIM}Los filtros locales se aplican solo a esta página; prueba a quitar filtros o cambiar de página.${COLORS.RESET}`);
    } else {
      body.push(`  ${COLORS.BOLD}${COLORS.TEXT_MUTED}Resultados (${this.selectedIndex + 1}/${this.results.length})${this.isLoading ? ' · actualizando…' : ''}${COLORS.RESET}`);
      const itemBlockHeight = compact ? 4 : 5;
      if (bodyRows <= 1) {
        // Sin filas para elementos: al menos se muestra el estado anterior.
      } else {
        const availForItems = Math.max(1, bodyRows - 1);
        const pageSize = Math.max(1, Math.min(20, Math.floor(availForItems / itemBlockHeight)));
        this.lastPageSize = pageSize;
        const startIdx = selectionWindow(this.results.length, this.selectedIndex, pageSize).start;
        const visibleItems = this.results.slice(startIdx, startIdx + pageSize);
        const useThumbnails = width >= 76 && !compact;
        const gutter = 10;
        const activeStyle = selectionStyle();
        const textBudget = Math.max(12, width - (useThumbnails ? gutter + 8 : 6));
        const bodyStartRow = top.length;

        visibleItems.forEach((item, idx) => {
          const actualIdx = startIdx + idx;
          const isSelected = actualIdx === this.selectedIndex && this.focusMode === 'results';
          const titleLine = isSelected
            ? `${activeStyle} ${COLORS.ORANGE}❯${COLORS.RESET}${activeStyle} ${truncate(item.title, textBudget)} ${COLORS.RESET}`
            : `   ${COLORS.TEXT_MAIN}${truncate(item.title, textBudget)}${COLORS.RESET}`;
          const meta = `${item.authorName} (@${item.authorUsername})${item.language ? ` · ${item.language}` : ''}`;
          const itemLines = [
            titleLine,
            `     ${COLORS.TEXT_MUTED}Autor:${COLORS.RESET} ${truncate(meta, Math.max(10, textBudget - 8))}   ${COLORS.TEXT_MUTED}Estado:${COLORS.RESET} ${item.statusLabel}`,
            `     ${COLORS.TEXT_DIM}Lecturas: ${formatNumber(item.reads)} · Votos: ${formatNumber(item.votes)} · Partes: ${item.chaptersCount}${COLORS.RESET}`,
            `     ${COLORS.TEXT_DIM}${truncate(item.description.replace(/\s+/g, ' '), Math.max(10, textBudget - 3))}${COLORS.RESET}`,
          ];
          const blockStart = bodyStartRow + body.length;
          if (!useThumbnails) {
            body.push(...itemLines.map((line) => `  ${line}`));
            return;
          }
          if (isSelected && item.coverUrl) {
            const remainingRows = Math.max(1, viewport.frameRows - footer.length - blockStart);
            const block = presentImage(item.coverUrl, { columns: gutter, rows: 4 }, { onReady: this.onImageReady, kind: 'cover' });
            const left = block.lines.map((line) => `  ${line}`);
            const composed = composeSideBySide(left, gutter + 2, itemLines, 2).slice(0, Math.min(itemLines.length, remainingRows));
            body.push(...composed);
            if (block.placement && blockStart + block.placement.heightCells <= viewport.frameRows - footer.length) {
              this.graphics.push({ ...block.placement, row: blockStart, column: 2 });
            }
          } else {
            const number = String(actualIdx + 1).padStart(2, ' ');
            const left = [`  ${COLORS.TEXT_DIM}${number.padEnd(gutter, ' ')}${COLORS.RESET}`];
            body.push(...composeSideBySide(left, gutter + 2, itemLines, 2));
          }
          if (!compact && !useThumbnails) body.push('');
        });
      }
    }

    return composeViewFrame({ width, height, header: top, body, footer, fill: true });
  }

  public getGraphics(): ImagePlacement[] {
    return this.graphics;
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if (event.key === 'escape') {
      if (this.focusMode === 'filters') {
        this.filtersPanel.cancel();
        this.setFocus('results');
      } else if (this.focusMode === 'input') {
        this.setFocus('results');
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
      if (this.focusMode === 'results') this.setFocus('input');
      else if (this.focusMode === 'input') {
        const filters = this.filtersPanel.getFilters(this.query);
        this.setFocus('filters');
        // Conservar idioma/status ya aplicados al abrir el borrador es responsabilidad del panel.
        void filters;
      } else {
        this.filtersPanel.cancel();
        this.setFocus('results');
      }
      return;
    }

    if (this.focusMode === 'filters') {
      const result = this.filtersPanel.handleKey(event);
      if (result.handled && result.action === 'apply') {
        this.filtersPanel.apply();
        this.setFocus('results');
        await this.performSearch(0);
      } else if (result.handled && result.action === 'cancel') {
        this.filtersPanel.cancel();
        this.setFocus('results');
      }
      // 'clear' limpia solo el borrador; nunca lanza una búsqueda por sí solo.
      return;
    }

    if (this.focusMode === 'input') {
      if (event.key === 'enter') {
        this.setFocus('results');
        await this.performSearch(0);
      } else if (event.key === 'backspace') {
        this.query = this.query.slice(0, -1);
      } else if (event.key.length === 1 && !event.ctrl && !event.alt && !event.mouse) {
        this.query += event.key;
      }
      return;
    }

    if (this.focusMode === 'results') {
      const lower = event.key.toLowerCase();
      if ((lower === 'v' || lower === 'p') && !event.ctrl) {
        const item = this.selectedItem();
        if (item) this.onPreview(item);
        return;
      }
      if (event.key === 'f' && !event.ctrl) {
        this.setFocus('filters');
        return;
      }
      if (event.key === 'up' || event.key === 'wheel-up') {
        this.moveSelection(event.key === 'wheel-up' ? -3 : -1);
      } else if (event.key === 'down' || event.key === 'wheel-down') {
        this.moveSelection(event.key === 'wheel-down' ? 3 : 1);
      } else if (event.key === 'pageup') {
        this.moveSelection(-this.lastPageSize);
      } else if (event.key === 'pagedown') {
        this.moveSelection(this.lastPageSize);
      } else if (event.key === 'home') {
        this.selectedIndex = 0;
      } else if (event.key === 'end') {
        this.selectedIndex = Math.max(0, this.results.length - 1);
      } else if (event.key === 'enter') {
        const item = this.selectedItem();
        if (item) this.onSelectStory(item);
      } else if (event.key === 'right' && this.hasMore) {
        await this.performSearch(this.offset + 20);
      } else if (event.key === 'left' && this.offset > 0) {
        await this.performSearch(Math.max(0, this.offset - 20));
      }
    }
  }
}
