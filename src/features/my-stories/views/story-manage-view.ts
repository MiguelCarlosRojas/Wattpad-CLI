import { ViewInterface, KeyPressEvent, MenuItem } from '../../../shared/types/navigation.types';
import { StoryMetadata, WattpadStoryDetails, WattpadStoryPart } from '../../../shared/types/story.types';
import { StoryService } from '../story-service';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { MenuListComponent } from '../../../platform/terminal/components/menu-list';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS } from '../../../shared/constants/colors.constants';
import { formatDate, formatNumber } from '../../../shared/utils/string-utils';
import { ManuscriptService } from '../../manuscripts/manuscript-service';
import { WattpadApiClient } from '../../../infrastructure/wattpad/wattpad-api';
import { openExternalUrl } from '../../../platform/browser/open-external';
import { DataState, dataStateLine } from '../../../shared/constants/data-state.constants';
import { env } from '../../../shared/config/env.config';
import { composeViewFrame, isScrollKey, resolveViewport, ScrollState } from '../../../platform/terminal/layout/viewport';
import { truncate } from '../../../shared/utils/ansi';

type ManageMode = 'menu' | 'info' | 'edit' | 'stats' | 'remote-chapters';

export class StoryManageView implements ViewInterface {
  public id = 'story-manage' as const;
  private story: StoryMetadata;
  private details: WattpadStoryDetails | null = null;
  private selectedIndex = 0;
  private remoteChapterIndex = 0;
  private scroll = new ScrollState();
  private remoteScroll = new ScrollState();
  private lastBodyRows = 6;
  private lastRemoteRows = 4;
  private statusMessage = '';
  private state: DataState = 'local';
  private loading = false;
  private viewMode: ManageMode = 'menu';
  private editTitle = '';
  private editDescription = '';
  private editField: 'title' | 'description' = 'title';

  private onOpenChapters: (story: StoryMetadata) => void;
  private onWriteNewChapter: (story: StoryMetadata) => void;
  private onReadStory: (story: StoryMetadata) => void;
  private onBack: () => void;

  private items: MenuItem[] = [
    { id: 'info', label: '1. Ver información completa', subtitle: 'Metadatos, descripción, fechas y estado' },
    { id: 'edit', label: '2. Editar título y sinopsis', subtitle: 'Guardado local; no modifica Wattpad' },
    { id: 'chapters', label: '3. Administrar capítulos locales', subtitle: 'Abrir, ordenar y editar el manuscrito local' },
    { id: 'new-chapter', label: '4. Escribir nuevo capítulo', subtitle: 'Editor interactivo sin conexión' },
    { id: 'remote-chapters', label: '5. Ver capítulos publicados', subtitle: 'Capítulos reales de Wattpad y sus comentarios' },
    { id: 'stats', label: '6. Consultar estadísticas', subtitle: 'Lecturas, votos y comentarios obtenidos' },
    { id: 'export', label: '7. Exportar manuscrito', subtitle: 'Generar archivo Markdown local' },
    { id: 'backup', label: '8. Crear copia de seguridad', subtitle: 'Copiar el manuscrito local con fecha' },
    { id: 'sync', label: '9. Actualizar datos de Wattpad', subtitle: 'Volver a consultar capítulos y métricas' },
    { id: 'publish', label: '10. Continuar publicación en Wattpad', subtitle: 'Abre el editor oficial; la CLI no publica por ti' },
    { id: 'back', label: '11. Volver a Mis historias', subtitle: 'Regresar a la lista de novelas' },
  ];

  constructor(
    story: StoryMetadata,
    onOpenChapters: (story: StoryMetadata) => void,
    onWriteNewChapter: (story: StoryMetadata) => void,
    onReadStory: (story: StoryMetadata) => void,
    onBack: () => void
  ) {
    this.story = story;
    this.onOpenChapters = onOpenChapters;
    this.onWriteNewChapter = onWriteNewChapter;
    this.onReadStory = onReadStory;
    this.onBack = onBack;
  }

  public async init(): Promise<void> {
    if (this.story.wattpadId) await this.refreshRemoteData(false);
  }

  private async refreshRemoteData(notify: boolean): Promise<void> {
    if (!this.story.wattpadId) {
      this.state = 'local';
      if (notify) this.statusMessage = 'Este manuscrito no tiene un identificador de Wattpad; solo existe en local.';
      return;
    }
    this.loading = true;
    if (notify) this.statusMessage = 'Consultando datos actualizados en Wattpad...';
    const result = await WattpadApiClient.getStoryDetailsResult(this.story.wattpadId, SessionManager.getSession());
    this.loading = false;
    if (!result.success) {
      this.state = 'partial';
      this.statusMessage = `No se pudieron actualizar los datos remotos: ${result.error}. Se conservan los datos ya obtenidos.`;
      return;
    }
    this.details = result.data;
    this.state = 'fresh';
    this.statusMessage = `Datos actualizados desde Wattpad · ${new Date(result.fetchedAt).toLocaleTimeString()}`;
  }

  private openOfficialEditor(): void {
    try {
      openExternalUrl(`${env.WATTPAD_BASE_URL}/myworks`);
      this.state = 'browser';
      this.statusMessage = 'Se abrió el editor oficial de Wattpad. La CLI no publica automáticamente; completa la publicación allí.';
    } catch (error) {
      this.state = 'unavailable';
      this.statusMessage = error instanceof Error ? error.message : 'No se pudo abrir el editor de Wattpad.';
    }
  }

  private openStoryInBrowser(): void {
    if (!this.story.wattpadUrl) {
      this.state = 'unavailable';
      this.statusMessage = 'Esta obra no tiene una página de Wattpad asociada.';
      return;
    }
    try {
      openExternalUrl(this.story.wattpadUrl);
      this.state = 'browser';
      this.statusMessage = 'Historia abierta en el navegador.';
    } catch (error) {
      this.state = 'unavailable';
      this.statusMessage = error instanceof Error ? error.message : 'No se pudo abrir Wattpad.';
    }
  }

  private openChapter(part?: WattpadStoryPart): void {
    const url = part?.url || this.story.wattpadUrl;
    if (!url) {
      this.state = 'unavailable';
      this.statusMessage = 'El capítulo no tiene un enlace oficial disponible.';
      return;
    }
    try {
      openExternalUrl(url);
      this.state = 'browser';
      this.statusMessage = 'Capítulo abierto en Wattpad para leer sus comentarios públicos.';
    } catch (error) {
      this.state = 'unavailable';
      this.statusMessage = error instanceof Error ? error.message : 'No se pudo abrir el capítulo.';
    }
  }

  public render(width: number, height: number): string[] {
    const viewport = resolveViewport(width, height);
    const { compact } = viewport;
    const top: string[] = [
      ...HeaderComponent.render({ width, connectedUser: SessionManager.getUsername(), height }),
      `  ${COLORS.BOLD}${COLORS.ORANGE}Administración de Historia:${COLORS.RESET} ${COLORS.TEXT_MAIN}${truncate(this.story.title, Math.max(12, width - 40))}${COLORS.RESET}`,
      `  ${COLORS.TEXT_MUTED}Estado:${COLORS.RESET} ${this.story.status.toUpperCase()} · ${COLORS.TEXT_MUTED}Capítulos:${COLORS.RESET} ${this.details ? this.details.parts.length : this.story.totalChapters} · ${COLORS.TEXT_MUTED}Género:${COLORS.RESET} ${this.story.genre || 'sin dato'}`,
    ];
    if (!compact) top.push('');
    if (this.loading) top.push(`  ${COLORS.ORANGE}Consultando Wattpad...${COLORS.RESET}`);
    else top.push(dataStateLine(this.state, truncate(this.statusMessage, Math.max(16, width - 6))));
    if (!compact) top.push('');

    const content: string[] = [];
    const cardStarts: number[] = [];
    const cardEnds: number[] = [];

    if (this.viewMode === 'menu') {
      const rendered = MenuListComponent.render(this.items, -1, { indent: 2, extraSpacing: false });
      // Cada opción ocupa una línea de título y otra de subtítulo.
      this.items.forEach((item, index) => {
        cardStarts[index] = content.length;
        const selected = index === this.selectedIndex;
        const pointer = selected ? `${COLORS.ORANGE}❯${COLORS.RESET} ` : '  ';
        const labelStyle = selected ? `${COLORS.ORANGE}` : COLORS.TEXT_MAIN;
        content.push(`  ${pointer}${labelStyle}${item.label}${COLORS.RESET}`);
        if (item.subtitle) content.push(`      ${COLORS.TEXT_DIM}${item.subtitle}${COLORS.RESET}`);
        cardEnds[index] = content.length;
      });
      void rendered;
    } else if (this.viewMode === 'info') {
      const d = this.details;
      content.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Información de la obra${COLORS.RESET}`);
      content.push(`    ${COLORS.TEXT_MUTED}ID local:${COLORS.RESET}          ${this.story.id}`);
      content.push(`    ${COLORS.TEXT_MUTED}ID Wattpad:${COLORS.RESET}        ${this.story.wattpadId || 'no asignado'}`);
      content.push(`    ${COLORS.TEXT_MUTED}Título:${COLORS.RESET}             ${d?.title || this.story.title}`);
      content.push(`    ${COLORS.TEXT_MUTED}Autor:${COLORS.RESET}              ${d ? `${d.authorDisplayName} (@${d.authorUsername})` : (this.story.authorDisplayName || 'sin dato')}`);
      content.push(`    ${COLORS.TEXT_MUTED}Idioma:${COLORS.RESET}             ${this.story.language || 'sin dato'}`);
      content.push(`    ${COLORS.TEXT_MUTED}Género:${COLORS.RESET}             ${d && d.categories.some((c) => !/^\d+$/.test(c)) ? d.categories.filter((c) => !/^\d+$/.test(c)).join(', ') : (this.story.genre || 'sin dato')}`);
      content.push(`    ${COLORS.TEXT_MUTED}Etiquetas:${COLORS.RESET}          ${d && d.tags.length ? `#${d.tags.join(' #')}` : (this.story.tags.length ? `#${this.story.tags.join(' #')}` : 'sin dato')}`);
      content.push(`    ${COLORS.TEXT_MUTED}Estado de publicación:${COLORS.RESET} ${d?.completed === undefined ? 'sin dato' : d.completed ? 'Completa' : 'En curso'}`);
      content.push(`    ${COLORS.TEXT_MUTED}Clasificación:${COLORS.RESET}      ${this.story.rating === 'mature' || d?.mature ? 'Adultos (+18)' : 'Todo público'}`);
      content.push(`    ${COLORS.TEXT_MUTED}Capítulos:${COLORS.RESET}          ${d ? d.parts.length : this.story.totalChapters}`);
      content.push(`    ${COLORS.TEXT_MUTED}Lecturas:${COLORS.RESET}           ${formatNumber(d?.reads ?? this.story.reads)}`);
      content.push(`    ${COLORS.TEXT_MUTED}Votos:${COLORS.RESET}              ${formatNumber(d?.votes ?? this.story.votes)}`);
      content.push(`    ${COLORS.TEXT_MUTED}Comentarios:${COLORS.RESET}        ${formatNumber(d?.comments ?? this.story.comments)}`);
      content.push(`    ${COLORS.TEXT_MUTED}Creada:${COLORS.RESET}             ${this.story.createdAt ? formatDate(this.story.createdAt) : 'sin fecha'}`);
      content.push(`    ${COLORS.TEXT_MUTED}Actualizada:${COLORS.RESET}         ${this.story.updatedAt ? formatDate(this.story.updatedAt) : 'sin fecha'}`);
      if (this.story.coverUrl || d?.coverUrl) content.push(`    ${COLORS.TEXT_MUTED}Portada:${COLORS.RESET}             ${truncate(d?.coverUrl || this.story.coverUrl || '', Math.max(16, width - 28))}`);
      if (this.story.wattpadUrl) content.push(`    ${COLORS.TEXT_MUTED}Página oficial:${COLORS.RESET}      ${truncate(this.story.wattpadUrl, Math.max(16, width - 28))}`);
      content.push('');
      content.push(`    ${COLORS.TEXT_MUTED}Sinopsis:${COLORS.RESET}`);
      content.push(`      ${COLORS.TEXT_MAIN}${d?.description || this.story.description || '(Sin descripción)'}${COLORS.RESET}`);
      content.push('');
      content.push(`  ${COLORS.TEXT_DIM}[Esc o Enter para volver al panel]${COLORS.RESET}`);
    } else if (this.viewMode === 'stats') {
      const d = this.details;
      content.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Estadísticas obtenidas${COLORS.RESET}`);
      content.push(`    ${COLORS.TEXT_MUTED}Lecturas:${COLORS.RESET}    ${formatNumber(d?.reads ?? this.story.reads)}`);
      content.push(`    ${COLORS.TEXT_MUTED}Votos:${COLORS.RESET}       ${formatNumber(d?.votes ?? this.story.votes)}`);
      content.push(`    ${COLORS.TEXT_MUTED}Comentarios:${COLORS.RESET} ${formatNumber(d?.comments ?? this.story.comments)}`);
      content.push(`    ${COLORS.TEXT_MUTED}Capítulos:${COLORS.RESET}   ${d ? d.parts.length : this.story.totalChapters}`);
      content.push('');
      content.push(`  ${COLORS.TEXT_DIM}${this.story.wattpadId ? 'Datos de Wattpad; actualiza con la opción 9.' : 'Manuscrito local: no existen estadísticas remotas.'}${COLORS.RESET}`);
      content.push('');
      content.push(`  ${COLORS.TEXT_DIM}[Esc o Enter para volver al panel]${COLORS.RESET}`);
    } else if (this.viewMode === 'edit') {
      content.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Edición local de la obra${COLORS.RESET}`);
      content.push(`  ${COLORS.TEXT_DIM}Estos cambios se guardan solo en el manuscrito local; Wattpad no se modifica.${COLORS.RESET}`);
      content.push('');
      const titlePointer = this.editField === 'title' ? `${COLORS.ORANGE}❯` : ' ';
      const descPointer = this.editField === 'description' ? `${COLORS.ORANGE}❯` : ' ';
      content.push(`  ${titlePointer} Título:${COLORS.RESET} ${this.editTitle}${this.editField === 'title' ? '_' : ''}`);
      content.push(`  ${descPointer} Sinopsis:${COLORS.RESET} ${this.editDescription}${this.editField === 'description' ? '_' : ''}`);
      content.push('');
      content.push(`  ${COLORS.TEXT_DIM}[Tab cambia de campo · Enter guarda localmente · Esc cancela]${COLORS.RESET}`);
    } else if (this.viewMode === 'remote-chapters') {
      content.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Capítulos publicados en Wattpad${COLORS.RESET}`);
      if (!this.details) {
        content.push(`  ${COLORS.TEXT_MUTED}No hay datos de capítulos remotos. Actualiza con la opción 9.${COLORS.RESET}`);
      } else if (this.details.parts.length === 0) {
        content.push(`  ${COLORS.TEXT_MUTED}Wattpad devolvió esta historia sin capítulos publicados.${COLORS.RESET}`);
      } else {
        this.details.parts.forEach((part, actualIndex) => {
          cardStarts[actualIndex] = content.length;
          const isSelected = actualIndex === this.remoteChapterIndex;
          const pointer = isSelected ? `${COLORS.ORANGE}❯${COLORS.RESET} ` : '  ';
          const titleStyle = isSelected ? `${COLORS.BOLD}${COLORS.ORANGE}` : COLORS.TEXT_MAIN;
          const comments = part.comments === undefined ? 'comentarios sin dato' : `${formatNumber(part.comments)} comentarios`;
          const updated = part.modifiedAt ? formatDate(part.modifiedAt) : 'sin fecha';
          content.push(`  ${pointer}${titleStyle}${truncate(part.title || `Parte ${actualIndex + 1}`, Math.max(12, width - 12))}${COLORS.RESET}`);
          content.push(`      ${COLORS.TEXT_MUTED}${comments} · ${updated}${COLORS.RESET}`);
          content.push('');
          cardEnds[actualIndex] = content.length;
        });
        content.push(`  ${COLORS.TEXT_DIM}L lee el capítulo en la CLI; Enter lo abre en Wattpad para ver comentarios.${COLORS.RESET}`);
      }
    }

    const footer = FooterComponent.render(this.viewMode === 'remote-chapters'
      ? ['↑↓ Elegir capítulo', 'PgUp/PgDn', 'L Leer en CLI', 'Enter Abrir en Wattpad', 'O Ver historia', 'Esc Volver']
      : this.viewMode === 'menu'
        ? ['↑↓ Navegar', 'PgUp/PgDn', 'Enter Seleccionar', 'Esc Volver']
        : this.viewMode === 'edit'
          ? ['Tab Campo', 'Enter Guardar local', 'Esc Cancelar']
          : ['↑↓ Scroll', 'PgUp/PgDn', 'Esc Volver'], width, height);
    const bodyRows = Math.max(1, viewport.frameRows - top.length - footer.length);
    this.lastBodyRows = bodyRows;
    this.lastRemoteRows = bodyRows;

    const sourceScroll = this.viewMode === 'remote-chapters' ? this.remoteScroll : this.scroll;
    sourceScroll.update(content.length, bodyRows);
    if (this.viewMode === 'menu' && cardStarts[this.selectedIndex] !== undefined) {
      const start = cardStarts[this.selectedIndex]!;
      const end = cardEnds[this.selectedIndex]!;
      if (start < sourceScroll.offset) sourceScroll.scrollTo(start);
      else if (end > sourceScroll.offset + bodyRows) sourceScroll.scrollTo(end - bodyRows);
    }
    if (this.viewMode === 'remote-chapters' && cardStarts[this.remoteChapterIndex] !== undefined) {
      const start = cardStarts[this.remoteChapterIndex]!;
      const end = cardEnds[this.remoteChapterIndex]!;
      if (start < sourceScroll.offset) sourceScroll.scrollTo(start);
      else if (end > sourceScroll.offset + bodyRows) sourceScroll.scrollTo(end - bodyRows);
    }
    const body = content.slice(sourceScroll.offset, sourceScroll.offset + bodyRows);
    return composeViewFrame({ width, height, header: top, body, footer, fill: true });
  }

  public async handleKey(event: KeyPressEvent): Promise<void> {
    if (this.viewMode === 'edit') {
      if (event.key === 'escape') {
        this.viewMode = 'menu';
      } else if (event.key === 'tab') {
        this.editField = this.editField === 'title' ? 'description' : 'title';
      } else if (event.key === 'enter') {
        if (this.editTitle.trim()) {
          this.story.title = this.editTitle.trim();
          this.story.description = this.editDescription.trim();
          this.story.status = this.story.wattpadId ? 'modified' : (this.story.status === 'published' ? 'local' : this.story.status);
          StoryService.updateStory(this.story);
          this.state = 'local';
          this.statusMessage = 'Título y sinopsis guardados localmente. Wattpad no fue modificado.';
        }
        this.viewMode = 'menu';
      } else if (event.key === 'backspace') {
        if (this.editField === 'title') this.editTitle = this.editTitle.slice(0, -1);
        else this.editDescription = this.editDescription.slice(0, -1);
      } else if (event.key.length === 1 && !event.ctrl && !event.alt) {
        if (this.editField === 'title') this.editTitle += event.key;
        else this.editDescription += event.key;
      }
      return;
    }

    if (this.viewMode === 'remote-chapters') {
      if (event.key === 'escape' || event.key === 'enter' && !this.details) {
        this.viewMode = 'menu';
        return;
      }
      const parts = this.details?.parts || [];
      const page = Math.max(1, Math.floor(this.lastRemoteRows / 3) - 1);
      if ((event.key === 'up' || event.key === 'wheel-up') && parts.length) {
        const delta = event.key === 'wheel-up' ? 3 : 1;
        this.remoteChapterIndex = (this.remoteChapterIndex - delta + parts.length * 10) % parts.length;
      } else if ((event.key === 'down' || event.key === 'wheel-down') && parts.length) {
        this.remoteChapterIndex = (this.remoteChapterIndex + (event.key === 'wheel-down' ? 3 : 1)) % parts.length;
      } else if (event.key === 'pageup' && parts.length) this.remoteChapterIndex = Math.max(0, this.remoteChapterIndex - page);
      else if (event.key === 'pagedown' && parts.length) this.remoteChapterIndex = Math.min(parts.length - 1, this.remoteChapterIndex + page);
      else if (event.key === 'home' && parts.length) this.remoteChapterIndex = 0;
      else if (event.key === 'end' && parts.length) this.remoteChapterIndex = parts.length - 1;
      else if (event.key.toLowerCase() === 'l') this.onReadStory(this.story);
      else if (event.key === 'enter') this.openChapter(parts[this.remoteChapterIndex]);
      else if (event.key.toLowerCase() === 'o') this.openStoryInBrowser();
      return;
    }

    if (this.viewMode !== 'menu') {
      if (isScrollKey(event.key)) {
        this.scroll.handleKey(event.key);
        return;
      }
      if (event.key === 'escape' || event.key === 'enter') {
        this.viewMode = 'menu';
        this.scroll.reset();
      }
      return;
    }

    if (event.key === 'escape') {
      this.onBack();
      return;
    }

    const menuPage = Math.max(1, Math.floor(this.lastBodyRows / 2) - 1);
    if (event.key === 'up' || event.key === 'wheel-up') {
      const delta = event.key === 'wheel-up' ? 3 : 1;
      this.selectedIndex = (this.selectedIndex - delta + this.items.length * 10) % this.items.length;
    } else if (event.key === 'down' || event.key === 'wheel-down') {
      this.selectedIndex = (this.selectedIndex + (event.key === 'wheel-down' ? 3 : 1)) % this.items.length;
    } else if (event.key === 'pageup') {
      this.selectedIndex = Math.max(0, this.selectedIndex - menuPage);
    } else if (event.key === 'pagedown') {
      this.selectedIndex = Math.min(this.items.length - 1, this.selectedIndex + menuPage);
    } else if (event.key === 'home') {
      this.selectedIndex = 0;
    } else if (event.key === 'end') {
      this.selectedIndex = this.items.length - 1;
    } else if (event.key === 'enter') {
      const selected = this.items[this.selectedIndex];
      if (selected.id === 'info') {
        this.viewMode = 'info';
      } else if (selected.id === 'edit') {
        this.editTitle = this.story.title;
        this.editDescription = this.story.description;
        this.editField = 'title';
        this.viewMode = 'edit';
      } else if (selected.id === 'chapters') {
        this.onOpenChapters(this.story);
      } else if (selected.id === 'new-chapter') {
        this.onWriteNewChapter(this.story);
      } else if (selected.id === 'remote-chapters') {
        if (!this.story.wattpadId) {
          this.state = 'local';
          this.statusMessage = 'Es un manuscrito local: todavía no tiene capítulos publicados en Wattpad.';
        } else {
          if (!this.details) await this.refreshRemoteData(true);
          this.viewMode = 'remote-chapters';
          this.remoteChapterIndex = 0;
        }
      } else if (selected.id === 'stats') {
        this.viewMode = 'stats';
      } else if (selected.id === 'export') {
        try {
          const file = ManuscriptService.exportStory(this.story);
          this.state = 'local';
          this.statusMessage = `Markdown exportado localmente: ${file}. Wattpad no fue modificado.`;
        } catch (error) {
          this.state = 'unavailable';
          this.statusMessage = error instanceof Error ? error.message : 'No se pudo exportar el manuscrito.';
        }
      } else if (selected.id === 'backup') {
        try {
          const dir = ManuscriptService.backupStory(this.story);
          this.state = 'local';
          this.statusMessage = `Copia de seguridad local creada: ${dir}`;
        } catch (error) {
          this.state = 'unavailable';
          this.statusMessage = error instanceof Error ? error.message : 'No se pudo crear la copia de seguridad.';
        }
      } else if (selected.id === 'sync') {
        await this.refreshRemoteData(true);
      } else if (selected.id === 'publish') {
        this.openOfficialEditor();
      } else if (selected.id === 'back') {
        this.onBack();
      }
    }
  }
}
