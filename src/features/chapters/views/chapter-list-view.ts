import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { ChapterMetadata } from '../../../shared/types/chapter.types';
import { StoryMetadata } from '../../../shared/types/story.types';
import { ChapterService } from '../chapter-service';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS, selectionStyle } from '../../../shared/constants/colors.constants';
import { formatDate } from '../../../shared/utils/string-utils';
import { ManuscriptService } from '../../manuscripts/manuscript-service';
import { composeViewFrame, resolveViewport, ScrollState } from '../../../platform/terminal/layout/viewport';
import { truncate } from '../../../shared/utils/ansi';

export class ChapterListView implements ViewInterface {
  public id = 'chapters' as const;
  private story: StoryMetadata;
  private chapters: ChapterMetadata[] = [];
  private selectedIndex = 0;
  private statusMessage = '';
  private importPath: string | null = null;
  private backups: string[] = [];
  private backupMode = false;
  private backupIndex = 0;
  private scroll = new ScrollState();
  private lastBodyRows = 6;
  private backupScroll = new ScrollState();

  private onEditChapter: (story: StoryMetadata, chapter: ChapterMetadata) => void;
  private onNewChapter: (story: StoryMetadata) => void;
  private onBack: () => void;

  constructor(
    story: StoryMetadata,
    onEditChapter: (story: StoryMetadata, chapter: ChapterMetadata) => void,
    onNewChapter: (story: StoryMetadata) => void,
    onBack: () => void
  ) {
    this.story = story;
    this.onEditChapter = onEditChapter;
    this.onNewChapter = onNewChapter;
    this.onBack = onBack;
  }

  public async init(): Promise<void> {
    this.chapters = ChapterService.getChapters(this.story.title || this.story.id);
    this.selectedIndex = 0;
  }

  public render(width: number, height: number): string[] {
    const viewport = resolveViewport(width, height);
    const { compact } = viewport;
    const user = SessionManager.getUsername();
    const top: string[] = [
      ...HeaderComponent.render({ width, connectedUser: user, height }),
      `  ${COLORS.BOLD}${COLORS.ORANGE}Capítulos de:${COLORS.RESET} ${COLORS.TEXT_MAIN}${truncate(this.story.title, Math.max(12, width - 26))}${COLORS.RESET} (${this.chapters.length} partes)`,
    ];
    if (this.importPath !== null) top.push(`  ${COLORS.INFO}Ruta del documento a importar: ${truncate(this.importPath, Math.max(8, width - 38))}_${COLORS.RESET}`);
    if (this.statusMessage) top.push(`  ${COLORS.TEXT_DIM}${truncate(this.statusMessage, Math.max(16, width - 4))}${COLORS.RESET}`);
    if (!compact) top.push('');

    const content: string[] = [];
    const cardStarts: number[] = [];
    const cardEnds: number[] = [];

    if (this.backupMode) {
      content.push(`  ${COLORS.BOLD}Versiones locales disponibles (${this.backups.length})${COLORS.RESET}`);
      this.backups.forEach((backup, index) => content.push(`  ${index === this.backupIndex ? `${COLORS.ORANGE}❯` : ' '} ${backup.split(/[\\/]/).pop()}`));
      content.push('  Enter restaura la copia seleccionada; Esc cancela.');
      content.push('');
    }

    if (this.chapters.length === 0 && !this.backupMode) {
      content.push(`  ${COLORS.TEXT_MUTED}Esta novela aún no tiene capítulos escritos.${COLORS.RESET}`);
      content.push(`  ${COLORS.TEXT_DIM}Presiona "N" o Enter para redactar tu primer capítulo.${COLORS.RESET}`);
      content.push('');
    } else if (!this.backupMode) {
      const activeStyle = selectionStyle();
      this.chapters.forEach((ch, idx) => {
        cardStarts[idx] = content.length;
        const isSelected = idx === this.selectedIndex;
        let statusBadge = `${COLORS.WARNING}Borrador${COLORS.RESET}`;
        if (ch.status === 'published') statusBadge = `${COLORS.SUCCESS}Publicado${COLORS.RESET}`;
        else if (ch.status === 'modified') statusBadge = `${COLORS.ORANGE}Modificado${COLORS.RESET}`;

        const paddedNum = String(ch.number).padStart(2, '0');
        const title = truncate(ch.title, Math.max(12, width - 34));
        if (isSelected) {
          content.push(`  ${activeStyle} ${COLORS.ORANGE}❯${COLORS.RESET}${activeStyle} Capítulo ${paddedNum}: ${title} ${COLORS.RESET}   ${statusBadge}`);
        } else {
          content.push(`     ${COLORS.TEXT_MAIN}Capítulo ${paddedNum}: ${title}${COLORS.RESET}   ${statusBadge}`);
        }
        content.push(`      ${COLORS.TEXT_MUTED}${ch.wordsCount} palabras · ${ch.charsCount} caracteres · ${COLORS.TEXT_DIM}Modificado: ${formatDate(ch.updatedAt)}${COLORS.RESET}`);
        content.push('');
        cardEnds[idx] = content.length;
      });
    }

    const footer = FooterComponent.render(this.importPath !== null
      ? ['Escribir ruta', 'Enter Importar', 'Esc Cancelar']
      : this.backupMode ? ['↑↓ Elegir versión', 'PgUp/PgDn', 'Enter Restaurar', 'Esc Cancelar']
        : ['↑↓ Navegar', 'Enter Abrir y Editar', 'N Nuevo capítulo', 'I Importar documento', 'E Exportar', 'V Versiones', 'Esc Volver'], width, height);
    const bodyRows = Math.max(1, viewport.frameRows - top.length - footer.length);
    this.lastBodyRows = bodyRows;

    if (this.backupMode) {
      this.backupScroll.update(content.length, bodyRows);
      const start = Math.max(0, Math.min(this.backups.length - 1, this.backupIndex) - 0);
      if (start < this.backupScroll.offset) this.backupScroll.scrollTo(start);
      else if (start + 1 > this.backupScroll.offset + bodyRows) this.backupScroll.scrollTo(start + 1 - bodyRows);
    } else {
      this.scroll.update(content.length, bodyRows);
      if (this.chapters.length > 0 && cardStarts[this.selectedIndex] !== undefined) {
        const start = cardStarts[this.selectedIndex]!;
        const end = cardEnds[this.selectedIndex]!;
        if (start < this.scroll.offset) this.scroll.scrollTo(start);
        else if (end > this.scroll.offset + bodyRows) this.scroll.scrollTo(end - bodyRows);
      }
    }

    const activeScroll = this.backupMode ? this.backupScroll : this.scroll;
    const body = content.slice(activeScroll.offset, activeScroll.offset + bodyRows);
    return composeViewFrame({ width, height, header: top, body, footer, fill: true });
  }

  public handleKey(event: KeyPressEvent): void {
    if (this.importPath !== null) {
      if (event.key === 'escape') this.importPath = null;
      else if (event.key === 'enter') {
        try {
          const imported = ManuscriptService.importDocument(this.importPath);
          const chapter = ChapterService.createNewChapter(this.story.title || this.story.id, imported.title);
          ChapterService.saveChapter(this.story.title || this.story.id, chapter, imported.content);
          this.chapters = ChapterService.getChapters(this.story.title || this.story.id);
          this.selectedIndex = this.chapters.findIndex((item) => item.id === chapter.id);
          this.statusMessage = `Importado localmente desde ${imported.source}`;
        } catch (error) { this.statusMessage = error instanceof Error ? error.message : 'No se pudo importar el documento.'; }
        this.importPath = null;
      } else if (event.key === 'backspace') this.importPath = this.importPath.slice(0, -1);
      else if (event.key.length === 1 && !event.ctrl && !event.alt) this.importPath += event.key;
      return;
    }
    if (this.backupMode) {
      if (event.key === 'escape') this.backupMode = false;
      else if ((event.key === 'up' || event.key === 'wheel-up') && this.backups.length) this.backupIndex = (this.backupIndex - (event.key === 'wheel-up' ? 3 : 1) + this.backups.length * 10) % this.backups.length;
      else if ((event.key === 'down' || event.key === 'wheel-down') && this.backups.length) this.backupIndex = (this.backupIndex + (event.key === 'wheel-down' ? 3 : 1)) % this.backups.length;
      else if (event.key === 'pageup' && this.backups.length) this.backupIndex = Math.max(0, this.backupIndex - Math.max(1, this.lastBodyRows - 2));
      else if (event.key === 'pagedown' && this.backups.length) this.backupIndex = Math.min(this.backups.length - 1, this.backupIndex + Math.max(1, this.lastBodyRows - 2));
      else if (event.key === 'home' && this.backups.length) this.backupIndex = 0;
      else if (event.key === 'end' && this.backups.length) this.backupIndex = this.backups.length - 1;
      else if (event.key === 'enter') {
        const chapter = this.chapters[this.selectedIndex];
        const backup = this.backups[this.backupIndex];
        if (chapter && backup) {
          try {
            const content = ManuscriptService.readBackup(backup);
            ChapterService.saveChapter(this.story.title || this.story.id, chapter, content);
            this.chapters = ChapterService.getChapters(this.story.title || this.story.id);
            this.statusMessage = 'Versión restaurada localmente. La versión reemplazada quedó respaldada.';
          } catch (error) { this.statusMessage = error instanceof Error ? error.message : 'No se pudo restaurar la copia.'; }
          this.backupMode = false;
        }
      }
      return;
    }
    if (event.key === 'escape') {
      this.onBack();
      return;
    }

    if (event.key.toLowerCase() === 'n') {
      this.onNewChapter(this.story);
      return;
    }

    if (event.key.toLowerCase() === 'i') { this.importPath = ''; return; }
    if (event.key.toLowerCase() === 'e') {
      try { this.statusMessage = `Exportado localmente: ${ManuscriptService.exportStory(this.story)}`; }
      catch (error) { this.statusMessage = error instanceof Error ? error.message : 'No se pudo exportar el manuscrito.'; }
      return;
    }
    if (event.key.toLowerCase() === 'v') {
      const chapter = this.chapters[this.selectedIndex];
      if (!chapter?.filePath) { this.statusMessage = 'Selecciona un capítulo guardado para ver sus versiones.'; return; }
      this.backups = ManuscriptService.listChapterBackups(this.story.title || this.story.id, chapter.filePath);
      this.backupIndex = 0;
      this.backupMode = this.backups.length > 0;
      this.statusMessage = this.backups.length ? '' : 'Este capítulo todavía no tiene copias anteriores.';
      return;
    }

    if (this.backups.length > 0 && this.backupMode) {
      // El modo de copias usa su propio estado; aquí no hay más acciones.
    }
    const pageSize = Math.max(1, Math.floor(this.lastBodyRows / 3));
    if (event.key === 'up' || event.key === 'wheel-up') {
      if (this.chapters.length > 0) {
        const delta = event.key === 'wheel-up' ? 3 : 1;
        this.selectedIndex = (this.selectedIndex - delta + this.chapters.length * 10) % this.chapters.length;
      }
    } else if (event.key === 'down' || event.key === 'wheel-down') {
      if (this.chapters.length > 0) {
        this.selectedIndex = (this.selectedIndex + (event.key === 'wheel-down' ? 3 : 1)) % this.chapters.length;
      }
    } else if (event.key === 'pageup') {
      this.selectedIndex = Math.max(0, this.selectedIndex - pageSize);
    } else if (event.key === 'pagedown') {
      this.selectedIndex = Math.min(Math.max(0, this.chapters.length - 1), this.selectedIndex + pageSize);
    } else if (event.key === 'home') {
      this.selectedIndex = 0;
    } else if (event.key === 'end') {
      this.selectedIndex = Math.max(0, this.chapters.length - 1);
    } else if (event.key === 'enter') {
      if (this.chapters.length > 0 && this.chapters[this.selectedIndex]) {
        this.onEditChapter(this.story, this.chapters[this.selectedIndex]);
      } else {
        this.onNewChapter(this.story);
      }
    }
  }
}
