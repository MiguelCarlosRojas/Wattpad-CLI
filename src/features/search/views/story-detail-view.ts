import { ViewInterface, KeyPressEvent, MenuItem } from '../../../shared/types/navigation.types';
import { SearchResultItem } from '../../../shared/types/search.types';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { MenuListComponent } from '../../../platform/terminal/components/menu-list';
import { SessionManager } from '../../../auth/session/session-manager';
import { LocalStore } from '../../../infrastructure/persistence/local-store';
import { COLORS } from '../../../shared/constants/colors.constants';
import { formatNumber, formatDate } from '../../../shared/utils/string-utils';
import { StoryDetailsService } from '../story-details-service';
import { WattpadStoryDetails } from '../../../shared/types/story.types';
import { openExternalUrl } from '../../../platform/browser/open-external';

export class StoryDetailView implements ViewInterface {
  public id = 'story-detail' as const;
  private story: SearchResultItem;
  private selectedIndex = 0;
  private statusMessage = '';
  private details: WattpadStoryDetails | null = null;

  private onBack: () => void;
  private onReadStory: () => void;

  private items: MenuItem[] = [
    { id: 'read-chapters', label: 'Consultar capítulos', subtitle: 'Actualizar datos y contenido disponible de Wattpad' },
    { id: 'add-library', label: 'Guardar referencia local', subtitle: 'Guarda esta historia para leer sus capítulos' },
    { id: 'open-url', label: 'Abrir en Wattpad', subtitle: 'Ver la página web oficial de la historia' },
    { id: 'back', label: 'Volver a resultados', subtitle: 'Regresar a la lista de búsqueda' },
  ];

  constructor(story: SearchResultItem, onReadStory: () => void, onBack: () => void) {
    this.story = story;
    this.onReadStory = onReadStory;
    this.onBack = onBack;
  }

  public async init(): Promise<void> {
    const result = await StoryDetailsService.getDetails(this.story.id);
    if (result.success) {
      this.details = result.data;
      this.statusMessage = `Detalles actualizados desde Wattpad · ${new Date(result.fetchedAt).toLocaleTimeString()}`;
    } else this.statusMessage = `No se pudieron actualizar los detalles: ${result.error}`;
  }

  public render(width: number, height: number): string[] {
    const lines: string[] = [];
    const user = SessionManager.getUsername();

    lines.push(...HeaderComponent.render({ width, connectedUser: user }));

    lines.push(`  ${COLORS.BOLD}${COLORS.ORANGE}${this.story.title}${COLORS.RESET}`);
    lines.push(`  ${COLORS.TEXT_MUTED}Autor:${COLORS.RESET} ${this.story.authorName} (@${this.story.authorUsername})   ${COLORS.TEXT_MUTED}Estado:${COLORS.RESET} ${this.story.statusLabel}`);
    lines.push(`  ${COLORS.TEXT_MUTED}Género:${COLORS.RESET} ${this.story.genre}   ${COLORS.TEXT_MUTED}Capítulos:${COLORS.RESET} ${this.story.chaptersCount} partes`);
    lines.push(`  ${COLORS.TEXT_DIM}Lecturas: ${formatNumber(this.story.reads)} · Votos: ${formatNumber(this.story.votes)} · Actualizada: ${formatDate(this.story.lastUpdated)}${COLORS.RESET}`);

    if (this.story.tags && this.story.tags.length > 0) {
      lines.push(`  ${COLORS.TEXT_DIM}Etiquetas: #${this.story.tags.slice(0, 6).join(' #')}${COLORS.RESET}`);
    }

    lines.push('');
    lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Sinopsis:${COLORS.RESET}`);

    // Dividir descripción en líneas ajustadas
    const words = this.story.description.split(' ');
    let currentLine = '    ';
    words.forEach((w) => {
      if (currentLine.length + w.length > width - 6) {
        lines.push(`${COLORS.TEXT_MUTED}${currentLine}${COLORS.RESET}`);
        currentLine = '    ' + w + ' ';
      } else {
        currentLine += w + ' ';
      }
    });
    if (currentLine.trim()) {
      lines.push(`${COLORS.TEXT_MUTED}${currentLine}${COLORS.RESET}`);
    }

    lines.push('');
    if (this.statusMessage) {
      lines.push(`  ${this.statusMessage}`);
      lines.push('');
    }
    if (this.details) {
      lines.push(`  ${COLORS.TEXT_DIM}Consulta real: ${this.details.parts.length} partes, ${this.details.categories.length} categorías, ${this.details.tags.length} etiquetas${COLORS.RESET}`);
      lines.push('');
    }

    lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Acciones:${COLORS.RESET}`);
    lines.push('');
    const menuLines = MenuListComponent.render(this.items, this.selectedIndex, {
      indent: 2,
      extraSpacing: true,
    });
    lines.push(...menuLines);

    const currentLines = lines.length;
    const remaining = Math.max(1, height - currentLines - 4);
    for (let i = 0; i < remaining; i++) {
      lines.push('');
    }

    lines.push(...FooterComponent.render(['↑↓ Navegar', 'Enter Seleccionar', 'Esc Volver'], width));
    return lines;
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if (event.key.toLowerCase() === 'r' && !event.ctrl) {
      await this.init();
      return;
    }
    if (event.key === 'up') {
      this.selectedIndex = (this.selectedIndex - 1 + this.items.length) % this.items.length;
    } else if (event.key === 'down') {
      this.selectedIndex = (this.selectedIndex + 1) % this.items.length;
    } else if (event.key === 'escape') {
      this.onBack();
    } else if (event.key === 'enter') {
      const selected = this.items[this.selectedIndex];
      if (selected.id === 'read-chapters') {
        this.onReadStory();
      } else if (selected.id === 'add-library') {
        const lib = LocalStore.loadLibrary();
        const exists = lib.some((item) => item.storyId === this.story.id);
        if (!exists) {
          lib.push({
            storyId: this.story.id,
            title: this.story.title,
            authorUsername: this.story.authorUsername,
            authorDisplayName: this.story.authorName,
            description: this.story.description,
            coverUrl: this.story.coverUrl,
            genre: this.story.genre,
            chaptersCount: this.story.chaptersCount,
            lastUpdated: this.story.lastUpdated,
            wattpadUrl: this.story.wattpadUrl,
            addedAt: new Date().toISOString(),
          });
          LocalStore.saveLibrary(lib);
          this.statusMessage = `${COLORS.SUCCESS}✓ Referencia guardada localmente. Wattpad no fue modificado.${COLORS.RESET}`;
        } else {
          this.statusMessage = `${COLORS.WARNING}Esta historia ya está en tu biblioteca.${COLORS.RESET}`;
        }
      } else if (selected.id === 'open-url') {
        try {
          openExternalUrl(this.story.wattpadUrl);
          this.statusMessage = `${COLORS.INFO}Historia abierta en el navegador.${COLORS.RESET}`;
        } catch (error) {
          this.statusMessage = `${COLORS.WARNING}${error instanceof Error ? error.message : 'No se pudo abrir Wattpad.'}${COLORS.RESET}`;
        }
      } else if (selected.id === 'back') {
        this.onBack();
      }
    }
  }
}
