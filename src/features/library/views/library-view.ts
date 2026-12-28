import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { LibraryItem } from '../../../shared/types/library.types';
import { LibraryService } from '../library-service';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS, selectionStyle } from '../../../shared/constants/colors.constants';
import { formatDate } from '../../../shared/utils/string-utils';
import { DataState, dataStateLine } from '../../../shared/constants/data-state.constants';
import { composeViewFrame, resolveViewport, ScrollState } from '../../../platform/terminal/layout/viewport';
import { truncate } from '../../../shared/utils/ansi';

export class LibraryView implements ViewInterface {
  public id = 'library' as const;
  private items: LibraryItem[] = [];
  private selectedIndex = 0;
  private filterQuery = '';
  private filterSort: 'recent' | 'alpha' = 'recent';
  private isSearching = false;
  private statusMessage = '';
  private state: DataState = 'fresh';
  private loading = false;
  private offset = 0;
  private hasMore = false;
  private scroll = new ScrollState();
  private lastBodyRows = 5;

  private onBack: () => void;

  constructor(onBack: () => void) {
    this.onBack = onBack;
  }

  public async init(): Promise<void> {
    await this.load(0, false);
  }

  private async load(offset: number, append: boolean): Promise<void> {
    this.loading = true;
    this.statusMessage = offset === 0 ? 'Consultando la biblioteca en Wattpad...' : `Cargando desde el desplazamiento ${offset}...`;
    const result = await LibraryService.getLibrary(offset);
    this.loading = false;
    if (result.success) {
      if (append) {
        const seen = new Set(this.items.map((item) => item.storyId));
        for (const item of result.data) {
          if (!seen.has(item.storyId)) {
            this.items.push(item);
            seen.add(item.storyId);
          }
        }
      } else {
        this.items = result.data;
      }
      this.offset = offset;
      this.hasMore = Boolean(result.pagination?.hasMore);
      this.state = this.items.length ? 'fresh' : 'empty';
      this.statusMessage = this.items.length
        ? `Biblioteca actualizada desde Wattpad · ${new Date(result.fetchedAt).toLocaleTimeString()}${result.pagination?.total === undefined ? '' : ` · ${result.pagination.total} historias`}`
        : 'Wattpad respondió correctamente y la biblioteca no contiene historias.';
    } else {
      if (!append) this.items = [];
      this.state = 'unavailable';
      this.statusMessage = `No se pudo consultar la biblioteca: ${result.error}`;
      this.hasMore = false;
    }
    this.selectedIndex = Math.min(this.selectedIndex, Math.max(0, this.items.length - 1));
  }

  private getFilteredItems(): LibraryItem[] {
    let list = this.items;
    if (this.filterQuery.trim()) {
      const q = this.filterQuery.toLowerCase();
      list = list.filter((i) => i.title.toLowerCase().includes(q) || i.authorUsername.toLowerCase().includes(q));
    }
    if (this.filterSort === 'alpha') {
      return [...list].sort((a, b) => a.title.localeCompare(b.title));
    }
    return list;
  }

  public render(width: number, height: number): string[] {
    const viewport = resolveViewport(width, height);
    const { compact } = viewport;
    const top: string[] = [
      ...HeaderComponent.render({ width, connectedUser: SessionManager.getUsername(), height }),
      `  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Biblioteca personal de Wattpad${COLORS.RESET}`,
    ];

    const searchBorder = this.isSearching ? COLORS.ORANGE : COLORS.BORDER;
    top.push(`  ${COLORS.TEXT_MUTED}Buscar en mi biblioteca:${COLORS.RESET} ${searchBorder}${this.filterQuery}${this.isSearching ? '_' : ''}${COLORS.RESET}  ${COLORS.TEXT_DIM}(Orden: ${this.filterSort === 'recent' ? 'Recientes' : 'Alfabético'})${COLORS.RESET}`);
    if (this.loading) top.push(`  ${COLORS.ORANGE}Consultando Wattpad...${COLORS.RESET}`);
    else top.push(dataStateLine(this.state, this.statusMessage));
    if (!compact) top.push('');

    const content: string[] = [];
    const cardStarts: number[] = [];
    const cardEnds: number[] = [];
    const filtered = this.getFilteredItems();
    this.selectedIndex = Math.min(this.selectedIndex, Math.max(0, filtered.length - 1));

    if (filtered.length === 0) {
      if (this.state === 'unavailable') {
        content.push(`  ${COLORS.WARNING}La consulta falló; no se puede confirmar si la biblioteca está vacía. No se usó la caché local como sustituto.${COLORS.RESET}`);
      } else if (this.filterQuery) {
        content.push(`  ${COLORS.TEXT_MUTED}Ninguna historia de la página actual coincide con "${this.filterQuery}".${COLORS.RESET}`);
      } else {
        content.push(`  ${COLORS.TEXT_MUTED}Wattpad confirmó que la biblioteca está vacía. No se inventaron historias.${COLORS.RESET}`);
        content.push(`  ${COLORS.TEXT_DIM}Usa "Buscar novelas" para descubrir historias.${COLORS.RESET}`);
      }
      content.push('');
    } else {
      const activeStyle = selectionStyle();
      filtered.forEach((item, actualIndex) => {
        cardStarts[actualIndex] = content.length;
        const isSelected = actualIndex === this.selectedIndex && !this.isSearching;
        if (isSelected) {
          content.push(`  ${activeStyle} ${COLORS.ORANGE}❯${COLORS.RESET}${activeStyle} ${truncate(item.title, Math.max(16, width - 10))} ${COLORS.RESET}`);
        } else {
          content.push(`     ${COLORS.TEXT_MAIN}${truncate(item.title, Math.max(16, width - 10))}${COLORS.RESET}`);
        }
        content.push(`      ${COLORS.TEXT_MUTED}Autor:${COLORS.RESET} @${item.authorUsername} · ${COLORS.TEXT_MUTED}Género:${COLORS.RESET} ${item.genre || 'sin dato'} · ${item.chaptersCount} partes`);
        content.push(`      ${COLORS.TEXT_DIM}Actualizada: ${item.lastUpdated ? formatDate(item.lastUpdated) : 'sin fecha'} · ID: ${item.storyId}${COLORS.RESET}`);
        content.push(`      ${COLORS.TEXT_DIM}${truncate((item.description || 'Sin descripción').replace(/\s+/g, ' '), Math.max(20, width - 12))}${COLORS.RESET}`);
        content.push('');
        cardEnds[actualIndex] = content.length;
      });
      if (this.hasMore) content.push(`  ${COLORS.TEXT_DIM}Hay más historias disponibles. Presiona M para cargar la siguiente página.${COLORS.RESET}`);
    }

    const footer = FooterComponent.render(['↑↓ Navegar', 'R Actualizar', 'M Más', 'Tab Orden', '/ Buscar', 'D Quitar', 'Esc Volver'], width, height);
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
    if (this.isSearching) {
      if (event.key === 'enter' || event.key === 'escape') {
        this.isSearching = false;
      } else if (event.key === 'backspace') {
        this.filterQuery = this.filterQuery.slice(0, -1);
      } else if (event.key.length === 1 && !event.ctrl && !event.alt) {
        this.filterQuery += event.key;
      }
      return;
    }

    if (event.key === 'escape') {
      this.onBack();
      return;
    }

    if (event.key === 'tab') {
      this.filterSort = this.filterSort === 'recent' ? 'alpha' : 'recent';
      this.statusMessage = `Orden: ${this.filterSort === 'recent' ? 'Recientes' : 'Alfabético'}`;
      return;
    }

    if (event.key === '/' || (event.key === 'f' && event.ctrl)) {
      this.isSearching = true;
      return;
    }

    if (event.key.toLowerCase() === 'm' && !event.ctrl) {
      if (!this.hasMore) {
        this.statusMessage = 'Wattpad no indicó más historias en la biblioteca.';
        return;
      }
      await this.load(this.offset + 30, true);
      return;
    }

    const filtered = this.getFilteredItems();
    if (filtered.length === 0) return;
    const pageSize = Math.max(1, Math.floor(this.lastBodyRows / 5));
    const move = (delta: number): void => {
      this.selectedIndex = Math.max(0, Math.min(filtered.length - 1, this.selectedIndex + delta));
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
      this.selectedIndex = filtered.length - 1;
    } else if (event.key.toLowerCase() === 'd') {
      const item = filtered[this.selectedIndex];
      if (item) {
        LibraryService.removeFromLibrary(item.storyId);
        this.items = this.items.filter((i) => i.storyId !== item.storyId);
        this.state = this.items.length ? 'fresh' : 'empty';
        this.statusMessage = 'Quitada únicamente de la caché local; Wattpad no fue modificado.';
        this.selectedIndex = Math.min(this.selectedIndex, Math.max(0, this.items.length - 1));
      }
    }
  }
}
