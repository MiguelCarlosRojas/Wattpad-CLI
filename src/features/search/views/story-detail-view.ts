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
import { ImagePlacement } from '../../../shared/types/image.types';
import { presentImage } from '../../images/image-presenter';
import { composeSideBySide } from '../../../shared/utils/layout';
import { truncate } from '../../../shared/utils/ansi';

export class StoryDetailView implements ViewInterface {
  public id = 'story-detail' as const;
  private story: SearchResultItem;
  private selectedIndex = 0;
  private statusMessage = '';
  private details: WattpadStoryDetails | null = null;
  private graphics: ImagePlacement[] = [];

  private onBack: () => void;
  private onReadStory: () => void;
  private onPreview: (avatarUrl?: string) => void;
  private onUpdate: () => void;

  private items: MenuItem[] = [
    { id: 'cover', label: 'Ver portada ampliada', subtitle: 'Imagen real de Wattpad y visor del sistema' },
    { id: 'read-chapters', label: 'Consultar capítulos', subtitle: 'Actualizar datos y contenido disponible de Wattpad' },
    { id: 'add-library', label: 'Guardar referencia local', subtitle: 'Guarda esta historia para leer sus capítulos' },
    { id: 'open-url', label: 'Abrir en Wattpad', subtitle: 'Ver la página web oficial de la historia' },
    { id: 'back', label: 'Volver a resultados', subtitle: 'Regresar a la lista de búsqueda' },
  ];

  constructor(
    story: SearchResultItem,
    onReadStory: () => void,
    onBack: () => void,
    onPreview: (avatarUrl?: string) => void = () => {},
    onUpdate: () => void = () => {},
  ) {
    this.story = story;
    this.onReadStory = onReadStory;
    this.onBack = onBack;
    this.onPreview = onPreview;
    this.onUpdate = onUpdate;
  }

  public async init(): Promise<void> {
    const result = await StoryDetailsService.getDetails(this.story.id);
    if (result.success) {
      this.details = result.data;
      this.statusMessage = `Detalles actualizados desde Wattpad · ${new Date(result.fetchedAt).toLocaleTimeString()}`;
    } else this.statusMessage = `No se pudieron actualizar los detalles: ${result.error}`;
  }

  private coverUrl(): string | undefined {
    return this.details?.coverUrl || this.story.coverUrl;
  }

  private avatarUrl(): string | undefined {
    return this.story.authorAvatarUrl || this.details?.authorAvatarUrl;
  }

  public render(width: number, height: number): string[] {
    this.graphics = [];
    const lines: string[] = [];
    const user = SessionManager.getUsername();

    lines.push(...HeaderComponent.render({ width, connectedUser: user }));

    const infoLines: string[] = [
      `  ${COLORS.BOLD}${COLORS.ORANGE}${this.story.title}${COLORS.RESET}`,
      `  ${COLORS.TEXT_MUTED}Autor:${COLORS.RESET} ${this.story.authorName} (@${this.story.authorUsername})   ${COLORS.TEXT_MUTED}Estado:${COLORS.RESET} ${this.story.statusLabel}`,
      `  ${COLORS.TEXT_MUTED}Género:${COLORS.RESET} ${this.story.genre}   ${COLORS.TEXT_MUTED}Capítulos:${COLORS.RESET} ${this.story.chaptersCount} partes`,
      `  ${COLORS.TEXT_DIM}Lecturas: ${formatNumber(this.story.reads)} · Votos: ${formatNumber(this.story.votes)} · Actualizada: ${formatDate(this.story.lastUpdated)}${COLORS.RESET}`,
    ];
    if (this.story.tags && this.story.tags.length > 0) {
      infoLines.push(`  ${COLORS.TEXT_DIM}Etiquetas: #${this.story.tags.slice(0, 6).join(' #')}${COLORS.RESET}`);
    }

    if (width >= 76) {
      const coverBox = { columns: 18, rows: 6 };
      const cover = presentImage(this.coverUrl(), coverBox, { onReady: this.onUpdate });
      const avatarUrl = this.avatarUrl();
      const avatar = avatarUrl ? presentImage(avatarUrl, { columns: 6, rows: 3 }, { onReady: this.onUpdate }) : null;
      const left = [...cover.lines, '', ...(avatar ? avatar.lines : [])];
      const startRow = lines.length;
      lines.push(...composeSideBySide(left, coverBox.columns, infoLines, 2));

      if (cover.placement) this.graphics.push({ ...cover.placement, row: startRow, column: 2 });
      if (avatar?.placement) this.graphics.push({ ...avatar.placement, row: startRow + coverBox.rows + 1, column: 2 });

      if (cover.status === 'pending') {
        lines.push(`  ${COLORS.TEXT_DIM}Cargando portada real desde Wattpad…${COLORS.RESET}`);
      } else if (cover.status === 'graphics' || cover.status === 'unicode') {
        lines.push(`  ${COLORS.TEXT_DIM}Portada real de Wattpad${cover.status === 'unicode' ? ' · vista previa Unicode' : ''}.${COLORS.RESET}`);
      } else if (cover.status === 'error' && this.coverUrl()) {
        lines.push(`  ${COLORS.TEXT_DIM}${truncate(cover.message || 'Portada no disponible', width - 6)} · V abre la vista previa.${COLORS.RESET}`);
      }
    } else {
      lines.push(...infoLines);
    }

    lines.push('');
    lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Sinopsis:${COLORS.RESET}`);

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
    lines.push(...MenuListComponent.render(this.items, this.selectedIndex, { indent: 2, extraSpacing: true }));

    while (lines.length < height - 2) lines.push('');
    lines.push(...FooterComponent.render(['↑↓ Navegar', 'Enter Seleccionar', 'V Portada', 'Esc Volver'], width));
    return lines;
  }

  public getGraphics(): ImagePlacement[] {
    return this.graphics;
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if (event.key.toLowerCase() === 'r' && !event.ctrl) {
      await this.init();
      return;
    }
    if (event.key.toLowerCase() === 'v' && !event.ctrl) {
      this.onPreview(this.avatarUrl());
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
      if (selected.id === 'cover') {
        this.onPreview(this.avatarUrl());
      } else if (selected.id === 'read-chapters') {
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
