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
import { ImageService } from '../../../infrastructure/images/image-service';
import { composeSideBySide } from '../../../shared/utils/layout';
import { fitLines } from '../../../platform/terminal/layout/terminal-layout';
import { truncate, wrapText } from '../../../shared/utils/ansi';

export class StoryDetailView implements ViewInterface {
  public id = 'story-detail' as const;
  private story: SearchResultItem;
  private selectedIndex = 0;
  private statusMessage = '';
  private details: WattpadStoryDetails | null = null;
  private graphics: ImagePlacement[] = [];
  private active = true;
  private loadSeq = 0;

  private readonly onImageReady = (): void => {
    if (this.active) this.onUpdate();
  };

  private onBack: () => void;
  private onReadStory: () => void;
  private onPreview: (avatarUrl?: string) => void;
  private onUpdate: () => void;

  private items: MenuItem[] = [
    { id: 'cover', label: 'Ver portada ampliada', subtitle: 'Imagen HD de Wattpad y visor del sistema' },
    { id: 'read-chapters', label: 'Leer capítulos', subtitle: 'Abrir el lector con partes e imágenes reales' },
    { id: 'add-library', label: 'Guardar referencia local', subtitle: 'Guarda esta historia en tu caché local' },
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
    this.active = true;
    const seq = ++this.loadSeq;
    const result = await StoryDetailsService.getDetails(this.story.id);
    if (!this.active || seq !== this.loadSeq) return;
    if (result.success) {
      this.details = result.data;
      this.statusMessage = `Detalles actualizados · ${result.data.parts.length} partes · ${new Date(result.fetchedAt).toLocaleTimeString()}`;
    } else {
      this.statusMessage = `No se pudieron actualizar los detalles: ${result.error}`;
    }
  }

  public onEnter(): void {
    this.active = true;
  }

  public onLeave(): void {
    this.active = false;
    ImageService.unsubscribe(this.onImageReady);
  }

  private coverUrl(): string | undefined {
    return this.details?.coverUrl || this.story.coverUrl;
  }

  private avatarUrl(): string | undefined {
    return this.details?.authorAvatarUrl || this.story.authorAvatarUrl;
  }

  public render(width: number, height: number): string[] {
    this.graphics = [];
    const safeHeight = Math.max(12, height);
    const footerHeight = 3;
    const user = SessionManager.getUsername();

    const top = HeaderComponent.render({ width, connectedUser: user });
    const bodyStartRow = top.length;
    const bodyHeight = Math.max(4, safeHeight - 1 - bodyStartRow - footerHeight);
    const body: string[] = [];

    const infoLines: string[] = [
      `${COLORS.BOLD}${COLORS.ORANGE}${truncate(this.story.title, Math.max(16, width - 28))}${COLORS.RESET}`,
      `${COLORS.TEXT_MUTED}Autor:${COLORS.RESET} ${this.story.authorName} (@${this.story.authorUsername})   ${COLORS.TEXT_MUTED}Estado:${COLORS.RESET} ${this.story.statusLabel}`,
      `${COLORS.TEXT_MUTED}Género:${COLORS.RESET} ${this.story.genre || 'sin dato'}   ${COLORS.TEXT_MUTED}Capítulos:${COLORS.RESET} ${this.details?.parts.length ?? this.story.chaptersCount} partes`,
      `${COLORS.TEXT_DIM}Lecturas: ${formatNumber(this.story.reads)} · Votos: ${formatNumber(this.story.votes)} · Actualizada: ${formatDate(this.story.lastUpdated)}${COLORS.RESET}`,
    ];
    if (this.story.tags && this.story.tags.length > 0) {
      infoLines.push(`${COLORS.TEXT_DIM}Etiquetas: #${this.story.tags.slice(0, 6).join(' #')}${COLORS.RESET}`);
    }

    if (width >= 76) {
      const coverBox = { columns: 18, rows: 7 };
      const cover = presentImage(this.coverUrl(), coverBox, { onReady: this.onImageReady });
      const avatarUrl = this.avatarUrl();
      const avatarBox = { columns: 8, rows: 3 };
      const avatar = avatarUrl ? presentImage(avatarUrl, avatarBox, { onReady: this.onImageReady }) : null;
      const left = [...cover.lines, ...(avatar ? ['', ...avatar.lines] : [])].map((line) => `  ${line}`);

      const resMeta = cover.sourceWidth && cover.sourceHeight
        ? ` · ${cover.sourceWidth}×${cover.sourceHeight} px`
        : '';
      if (cover.status === 'pending') {
        infoLines.push(`${COLORS.TEXT_DIM}Cargando portada HD de Wattpad…${COLORS.RESET}`);
      } else if (cover.status === 'graphics' || cover.status === 'unicode') {
        infoLines.push(`${COLORS.TEXT_DIM}Portada real${resMeta}${cover.status === 'unicode' ? ' (Unicode)' : ''}${COLORS.RESET}`);
      } else if (cover.status === 'error' && this.coverUrl()) {
        infoLines.push(`${COLORS.WARNING}${truncate(cover.message || 'Portada no disponible', Math.max(16, width - 30))}${COLORS.RESET}`);
      }

      const startRow = bodyStartRow + body.length;
      const synopsisLines = wrapText(this.story.description || 'Sin sinopsis.', Math.max(20, width - coverBox.columns - 8)).slice(0, 5);
      const rightPanel = [
        ...infoLines,
        '',
        `${COLORS.BOLD}${COLORS.TEXT_MAIN}Sinopsis:${COLORS.RESET}`,
        ...synopsisLines.map((line) => `${COLORS.TEXT_MUTED}${line}${COLORS.RESET}`),
      ];
      body.push(...composeSideBySide(left, coverBox.columns + 2, rightPanel, 2));

      if (cover.placement && startRow + cover.placement.heightCells <= bodyStartRow + bodyHeight) {
        this.graphics.push({ ...cover.placement, row: startRow, column: 2 });
      }
      if (avatar?.placement && startRow + coverBox.rows + 1 + avatar.placement.heightCells <= bodyStartRow + bodyHeight) {
        this.graphics.push({ ...avatar.placement, row: startRow + coverBox.rows + 1, column: 2 });
      }
    } else {
      body.push(...infoLines.map((l) => `  ${l}`));
      body.push('');
      for (const line of wrapText(this.story.description || 'Sin sinopsis.', Math.max(20, width - 6)).slice(0, 4)) {
        body.push(`  ${COLORS.TEXT_MUTED}${line}${COLORS.RESET}`);
      }
    }

    body.push('');
    if (this.statusMessage) {
      body.push(`  ${COLORS.TEXT_DIM}${truncate(this.statusMessage, Math.max(16, width - 6))}${COLORS.RESET}`);
    }
    body.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Acciones:${COLORS.RESET}`);
    const compactMenu = bodyHeight - body.length < this.items.length * 3;
    body.push(...MenuListComponent.render(this.items, this.selectedIndex, { indent: 2, extraSpacing: !compactMenu }));

    const footer = FooterComponent.render(['↑↓ Navegar', 'Enter Seleccionar', 'V Portada/Avatar', 'Esc Volver'], width);
    return fitLines([...top, ...fitLines(body, bodyHeight), ...footer], Math.max(8, safeHeight - 1));
  }

  public getGraphics(): ImagePlacement[] {
    return this.graphics;
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if (event.key.toLowerCase() === 'r' && !event.ctrl) {
      await this.init();
      return;
    }
    if ((event.key.toLowerCase() === 'v' || event.key.toLowerCase() === 'p') && !event.ctrl) {
      this.onPreview(this.avatarUrl());
      return;
    }
    if (event.key === 'up' || event.key === 'wheel-up') {
      this.selectedIndex = (this.selectedIndex - 1 + this.items.length) % this.items.length;
    } else if (event.key === 'down' || event.key === 'wheel-down') {
      this.selectedIndex = (this.selectedIndex + 1) % this.items.length;
    } else if (event.key === 'escape') {
      this.onBack();
    } else if (event.key === 'enter') {
      const selected = this.items[this.selectedIndex];
      if (!selected) return;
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
            coverUrl: this.coverUrl(),
            genre: this.story.genre,
            chaptersCount: this.story.chaptersCount,
            lastUpdated: this.story.lastUpdated,
            wattpadUrl: this.story.wattpadUrl,
            addedAt: new Date().toISOString(),
          });
          LocalStore.saveLibrary(lib);
          this.statusMessage = '✓ Referencia guardada localmente. Wattpad no fue modificado.';
        } else {
          this.statusMessage = 'Esta historia ya está en tu biblioteca local.';
        }
      } else if (selected.id === 'open-url') {
        try {
          openExternalUrl(this.story.wattpadUrl);
          this.statusMessage = 'Historia abierta en el navegador.';
        } catch (error) {
          this.statusMessage = error instanceof Error ? error.message : 'No se pudo abrir Wattpad.';
        }
      } else if (selected.id === 'back') {
        this.onBack();
      }
    }
  }
}
