import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { LibraryItem } from '../../../shared/types/library.types';
import { LibraryService } from '../library-service';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS, selectionStyle } from '../../../shared/constants/colors.constants';
import { formatDate } from '../../../shared/utils/string-utils';
import { DataState, dataStateLine } from '../../../shared/constants/data-state.constants';
import { fitLines } from '../../../platform/terminal/layout/terminal-layout';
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
    const lines: string[] = [];
    lines.push(...HeaderComponent.render({ width, connectedUser: SessionManager.getUsername() }));
    lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Biblioteca personal de Wattpad${COLORS.RESET}`);
    lines.push('');

    const searchBorder = this.isSearching ? COLORS.ORANGE : COLORS.BORDER;
    lines.push(`  ${COLORS.TEXT_MUTED}Buscar en mi biblioteca:${COLORS.RESET} ${searchBorder}${this.filterQuery}${this.isSearching ? '_' : ''}${COLORS.RESET}  ${COLORS.TEXT_DIM}(Orden: ${this.filterSort === 'recent' ? 'Recientes' : 'Alfabético'})${COLORS.RESET}`);
    lines.push('');

    if (this.loading) lines.push(`  ${COLORS.ORANGE}Consultando Wattpad...${COLORS.RESET}`);
    else lines.push(dataStateLine(this.state, this.statusMessage));
    lines.push('');

    const filtered = this.getFilteredItems();
    if (filtered.length === 0) {
      if (this.state === 'unavailable') {
        lines.push(`  ${COLORS.WARNING}La consulta falló; no se puede confirmar si la biblioteca está vacía. No se usó la caché local como sustituto.${COLORS.RESET}`);
      } else if (this.filterQuery) {
        lines.push(`  ${COLORS.TEXT_MUTED}Ninguna historia de la página actual coincide con "${this.filterQuery}".${COLORS.RESET}`);
      } else {
        lines.push(`  ${COLORS.TEXT_MUTED}Wattpad confirmó que la biblioteca está vacía. No se inventaron historias.${COLORS.RESET}`);
        lines.push(`  ${COLORS.TEXT_DIM}Usa "Buscar novelas" para descubrir historias.${COLORS.RESET}`);
      }
      lines.push('');
    } else {
      const pageSize = Math.max(1, Math.min(6, Math.floor(Math.max(5, height - 16) / 5)));
      const start = Math.max(0, Math.min(this.selectedIndex - Math.floor(pageSize / 2), filtered.length - pageSize));
      const activeStyle = selectionStyle();
      filtered.slice(start, start + pageSize).forEach((item, index) => {
        const actualIndex = start + index;
        const isSelected = actualIndex === this.selectedIndex && !this.isSearching;
        if (isSelected) {
          lines.push(`  ${activeStyle} ${COLORS.ORANGE}❯${COLORS.RESET}${activeStyle} ${truncate(item.title, Math.max(16, width - 10))} ${COLORS.RESET}`);
        } else {
          lines.push(`     ${COLORS.TEXT_MAIN}${truncate(item.title, Math.max(16, width - 10))}${COLORS.RESET}`);
        }
        lines.push(`      ${COLORS.TEXT_MUTED}Autor:${COLORS.RESET} @${item.authorUsername} · ${COLORS.TEXT_MUTED}Género:${COLORS.RESET} ${item.genre || 'sin dato'} · ${item.chaptersCount} partes`);
        lines.push(`      ${COLORS.TEXT_DIM}Actualizada: ${item.lastUpdated ? formatDate(item.lastUpdated) : 'sin fecha'} · ID: ${item.storyId}${COLORS.RESET}`);
        lines.push(`      ${COLORS.TEXT_DIM}${truncate((item.description || 'Sin descripción').replace(/\s+/g, ' '), Math.max(20, width - 12))}${COLORS.RESET}`);
        lines.push('');
      });
      if (this.hasMore) lines.push(`  ${COLORS.TEXT_DIM}Hay más historias disponibles. Presiona M para cargar la siguiente página.${COLORS.RESET}`);
    }

    const footer = FooterComponent.render(['↑↓ Navegar', 'R Actualizar', 'M Cargar más', 'Tab Orden', 'D Quitar caché local', 'Esc Volver'], width);
    return fitLines([...fitLines(lines, Math.max(5, height - 1 - footer.length)), ...footer], Math.max(8, height - 1));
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

    if (event.key === 'up' || event.key === 'wheel-up') {
      if (filtered.length > 0) this.selectedIndex = (this.selectedIndex - 1 + filtered.length) % filtered.length;
    } else if (event.key === 'down' || event.key === 'wheel-down') {
      if (filtered.length > 0) this.selectedIndex = (this.selectedIndex + 1) % filtered.length;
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
