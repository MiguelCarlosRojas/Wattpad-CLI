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
import { fitLines } from '../../../platform/terminal/layout/terminal-layout';

type ManageMode = 'menu' | 'info' | 'edit' | 'stats' | 'remote-chapters';

export class StoryManageView implements ViewInterface {
  public id = 'story-manage' as const;
  private story: StoryMetadata;
  private details: WattpadStoryDetails | null = null;
  private selectedIndex = 0;
  private remoteChapterIndex = 0;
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
    const lines: string[] = [];
    lines.push(...HeaderComponent.render({ width, connectedUser: SessionManager.getUsername() }));
    lines.push(`  ${COLORS.BOLD}${COLORS.ORANGE}Administración de Historia:${COLORS.RESET} ${COLORS.TEXT_MAIN}${this.story.title}${COLORS.RESET}`);
    lines.push(`  ${COLORS.TEXT_MUTED}Estado:${COLORS.RESET} ${this.story.status.toUpperCase()} · ${COLORS.TEXT_MUTED}Capítulos:${COLORS.RESET} ${this.details ? this.details.parts.length : this.story.totalChapters} · ${COLORS.TEXT_MUTED}Género:${COLORS.RESET} ${this.story.genre || 'sin dato'}`);
    lines.push('');
    if (this.loading) lines.push(`  ${COLORS.ORANGE}Consultando Wattpad...${COLORS.RESET}`);
    else lines.push(dataStateLine(this.state, this.statusMessage));
    lines.push('');

    if (this.viewMode === 'menu') {
      lines.push(...MenuListComponent.render(this.items, this.selectedIndex, { indent: 2, extraSpacing: false }));
    } else if (this.viewMode === 'info') {
      const d = this.details;
      lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Información de la obra${COLORS.RESET}`);
      lines.push(`    ${COLORS.TEXT_MUTED}ID local:${COLORS.RESET}          ${this.story.id}`);
      lines.push(`    ${COLORS.TEXT_MUTED}ID Wattpad:${COLORS.RESET}        ${this.story.wattpadId || 'no asignado'}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Título:${COLORS.RESET}             ${d?.title || this.story.title}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Autor:${COLORS.RESET}              ${d ? `${d.authorDisplayName} (@${d.authorUsername})` : (this.story.authorDisplayName || 'sin dato')}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Idioma:${COLORS.RESET}             ${this.story.language || 'sin dato'}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Género:${COLORS.RESET}             ${d && d.categories.some((c) => !/^\d+$/.test(c)) ? d.categories.filter((c) => !/^\d+$/.test(c)).join(', ') : (this.story.genre || 'sin dato')}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Etiquetas:${COLORS.RESET}          ${d && d.tags.length ? `#${d.tags.join(' #')}` : (this.story.tags.length ? `#${this.story.tags.join(' #')}` : 'sin dato')}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Estado de publicación:${COLORS.RESET} ${d?.completed === undefined ? 'sin dato' : d.completed ? 'Completa' : 'En curso'}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Clasificación:${COLORS.RESET}      ${this.story.rating === 'mature' || d?.mature ? 'Adultos (+18)' : 'Todo público'}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Capítulos:${COLORS.RESET}          ${d ? d.parts.length : this.story.totalChapters}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Lecturas:${COLORS.RESET}           ${formatNumber(d?.reads ?? this.story.reads)}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Votos:${COLORS.RESET}              ${formatNumber(d?.votes ?? this.story.votes)}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Comentarios:${COLORS.RESET}        ${formatNumber(d?.comments ?? this.story.comments)}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Creada:${COLORS.RESET}             ${this.story.createdAt ? formatDate(this.story.createdAt) : 'sin fecha'}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Actualizada:${COLORS.RESET}         ${this.story.updatedAt ? formatDate(this.story.updatedAt) : 'sin fecha'}`);
      if (this.story.coverUrl || d?.coverUrl) lines.push(`    ${COLORS.TEXT_MUTED}Portada:${COLORS.RESET}             ${d?.coverUrl || this.story.coverUrl}`);
      if (this.story.wattpadUrl) lines.push(`    ${COLORS.TEXT_MUTED}Página oficial:${COLORS.RESET}      ${this.story.wattpadUrl}`);
      lines.push('');
      lines.push(`    ${COLORS.TEXT_MUTED}Sinopsis:${COLORS.RESET}`);
      lines.push(`      ${COLORS.TEXT_MAIN}${d?.description || this.story.description || '(Sin descripción)'}${COLORS.RESET}`);
      lines.push('');
      lines.push(`  ${COLORS.TEXT_DIM}[Esc o Enter para volver al panel]${COLORS.RESET}`);
    } else if (this.viewMode === 'stats') {
      const d = this.details;
      lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Estadísticas obtenidas${COLORS.RESET}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Lecturas:${COLORS.RESET}    ${formatNumber(d?.reads ?? this.story.reads)}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Votos:${COLORS.RESET}       ${formatNumber(d?.votes ?? this.story.votes)}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Comentarios:${COLORS.RESET} ${formatNumber(d?.comments ?? this.story.comments)}`);
      lines.push(`    ${COLORS.TEXT_MUTED}Capítulos:${COLORS.RESET}   ${d ? d.parts.length : this.story.totalChapters}`);
      lines.push('');
      lines.push(`  ${COLORS.TEXT_DIM}${this.story.wattpadId ? 'Datos de Wattpad; actualiza con la opción 9.' : 'Manuscrito local: no existen estadísticas remotas.'}${COLORS.RESET}`);
      lines.push('');
      lines.push(`  ${COLORS.TEXT_DIM}[Esc o Enter para volver al panel]${COLORS.RESET}`);
    } else if (this.viewMode === 'edit') {
      lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Edición local de la obra${COLORS.RESET}`);
      lines.push(`  ${COLORS.TEXT_DIM}Estos cambios se guardan solo en el manuscrito local; Wattpad no se modifica.${COLORS.RESET}`);
      lines.push('');
      const titlePointer = this.editField === 'title' ? `${COLORS.ORANGE}❯` : ' ';
      const descPointer = this.editField === 'description' ? `${COLORS.ORANGE}❯` : ' ';
      lines.push(`  ${titlePointer} Título:${COLORS.RESET} ${this.editTitle}${this.editField === 'title' ? '_' : ''}`);
      lines.push(`  ${descPointer} Sinopsis:${COLORS.RESET} ${this.editDescription}${this.editField === 'description' ? '_' : ''}`);
      lines.push('');
      lines.push(`  ${COLORS.TEXT_DIM}[Tab cambia de campo · Enter guarda localmente · Esc cancela]${COLORS.RESET}`);
    } else if (this.viewMode === 'remote-chapters') {
      lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Capítulos publicados en Wattpad${COLORS.RESET}`);
      if (!this.details) {
        lines.push(`  ${COLORS.TEXT_MUTED}No hay datos de capítulos remotos. Actualiza con la opción 9.${COLORS.RESET}`);
      } else if (this.details.parts.length === 0) {
        lines.push(`  ${COLORS.TEXT_MUTED}Wattpad devolvió esta historia sin capítulos publicados.${COLORS.RESET}`);
      } else {
        const pageSize = Math.max(1, Math.min(10, height - 16));
        const start = Math.max(0, Math.min(this.remoteChapterIndex - Math.floor(pageSize / 2), this.details.parts.length - pageSize));
        this.details.parts.slice(start, start + pageSize).forEach((part, index) => {
          const actualIndex = start + index;
          const isSelected = actualIndex === this.remoteChapterIndex;
          const pointer = isSelected ? `${COLORS.ORANGE}❯${COLORS.RESET} ` : '  ';
          const titleStyle = isSelected ? `${COLORS.BOLD}${COLORS.ORANGE}` : COLORS.TEXT_MAIN;
          const comments = part.comments === undefined ? 'comentarios sin dato' : `${formatNumber(part.comments)} comentarios`;
          const updated = part.modifiedAt ? formatDate(part.modifiedAt) : 'sin fecha';
          lines.push(`  ${pointer}${titleStyle}${part.title || `Parte ${actualIndex + 1}`}${COLORS.RESET}`);
          lines.push(`      ${COLORS.TEXT_MUTED}${comments} · ${updated}${COLORS.RESET}`);
          lines.push('');
        });
        lines.push(`  ${COLORS.TEXT_DIM}L lee el capítulo en la CLI; Enter lo abre en Wattpad para ver comentarios.${COLORS.RESET}`);
      }
    }

    const footer = FooterComponent.render(this.viewMode === 'remote-chapters'
      ? ['↑↓ Elegir capítulo', 'L Leer en CLI', 'Enter Abrir en Wattpad', 'O Ver historia', 'Esc Volver']
      : this.viewMode === 'menu'
        ? ['↑↓ Navegar', 'Enter Seleccionar', 'Esc Volver']
        : this.viewMode === 'edit'
          ? ['Tab Campo', 'Enter Guardar local', 'Esc Cancelar']
          : ['Esc Volver'], width);
    return fitLines([...fitLines(lines, Math.max(5, height - 1 - footer.length)), ...footer], Math.max(8, height - 1));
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
      if ((event.key === 'up' || event.key === 'wheel-up') && parts.length) this.remoteChapterIndex = (this.remoteChapterIndex - 1 + parts.length) % parts.length;
      else if ((event.key === 'down' || event.key === 'wheel-down') && parts.length) this.remoteChapterIndex = (this.remoteChapterIndex + 1) % parts.length;
      else if (event.key.toLowerCase() === 'l') this.onReadStory(this.story);
      else if (event.key === 'enter') this.openChapter(parts[this.remoteChapterIndex]);
      else if (event.key.toLowerCase() === 'o') this.openStoryInBrowser();
      return;
    }

    if (this.viewMode !== 'menu') {
      if (event.key === 'escape' || event.key === 'enter') {
        this.viewMode = 'menu';
      }
      return;
    }

    if (event.key === 'escape') {
      this.onBack();
      return;
    }

    if (event.key === 'up' || event.key === 'wheel-up') {
      this.selectedIndex = (this.selectedIndex - 1 + this.items.length) % this.items.length;
    } else if (event.key === 'down' || event.key === 'wheel-down') {
      this.selectedIndex = (this.selectedIndex + 1) % this.items.length;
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
