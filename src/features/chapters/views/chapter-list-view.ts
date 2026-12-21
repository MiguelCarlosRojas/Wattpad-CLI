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
import { fitLines } from '../../../platform/terminal/layout/terminal-layout';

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
    const lines: string[] = [];
    const user = SessionManager.getUsername();

    lines.push(...HeaderComponent.render({ width, connectedUser: user }));
    lines.push(`  ${COLORS.BOLD}${COLORS.ORANGE}Capítulos de:${COLORS.RESET} ${COLORS.TEXT_MAIN}${this.story.title}${COLORS.RESET} (${this.chapters.length} partes)`);
    if (this.importPath !== null) lines.push(`  ${COLORS.INFO}Ruta del documento a importar: ${this.importPath}_${COLORS.RESET}`);
    if (this.statusMessage) lines.push(`  ${COLORS.TEXT_DIM}${this.statusMessage}${COLORS.RESET}`);
    lines.push('');

    if (this.backupMode) {
      lines.push(`  ${COLORS.BOLD}Versiones locales disponibles (${this.backups.length})${COLORS.RESET}`);
      this.backups.forEach((backup, index) => lines.push(`  ${index === this.backupIndex ? `${COLORS.ORANGE}❯` : ' '} ${backup.split(/[\\/]/).pop()}`));
      lines.push('  Enter restaura la copia seleccionada; Esc cancela.');
    }

    if (this.chapters.length === 0) {
      lines.push(`  ${COLORS.TEXT_MUTED}Esta novela aún no tiene capítulos escritos.${COLORS.RESET}`);
      lines.push(`  ${COLORS.TEXT_DIM}Presiona "N" o Enter para redactar tu primer capítulo.${COLORS.RESET}`);
      lines.push('');
    } else {
      const activeStyle = selectionStyle();
      this.chapters.forEach((ch, idx) => {
        const isSelected = idx === this.selectedIndex;
        let statusBadge = `${COLORS.WARNING}Borrador${COLORS.RESET}`;
        if (ch.status === 'published') statusBadge = `${COLORS.SUCCESS}Publicado${COLORS.RESET}`;
        else if (ch.status === 'modified') statusBadge = `${COLORS.ORANGE}Modificado${COLORS.RESET}`;

        const paddedNum = String(ch.number).padStart(2, '0');
        if (isSelected) {
          lines.push(`  ${activeStyle} ${COLORS.ORANGE}❯${COLORS.RESET}${activeStyle} Capítulo ${paddedNum}: ${ch.title} ${COLORS.RESET}   ${statusBadge}`);
        } else {
          lines.push(`     ${COLORS.TEXT_MAIN}Capítulo ${paddedNum}: ${ch.title}${COLORS.RESET}   ${statusBadge}`);
        }
        lines.push(`      ${COLORS.TEXT_MUTED}${ch.wordsCount} palabras · ${ch.charsCount} caracteres · ${COLORS.TEXT_DIM}Modificado: ${formatDate(ch.updatedAt)}${COLORS.RESET}`);
        lines.push('');
      });
    }

    const footer = FooterComponent.render(this.importPath !== null
      ? ['Escribir ruta', 'Enter Importar', 'Esc Cancelar']
      : this.backupMode ? ['↑↓ Elegir versión', 'Enter Restaurar', 'Esc Cancelar']
        : ['↑↓ Navegar', 'Enter Abrir y Editar', 'N Nuevo capítulo', 'I Importar documento', 'E Exportar', 'V Versiones', 'Esc Volver'], width);
    return fitLines([...fitLines(lines, Math.max(5, height - 1 - footer.length)), ...footer], Math.max(8, height - 1));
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
      else if (event.key === 'up' && this.backups.length) this.backupIndex = (this.backupIndex - 1 + this.backups.length) % this.backups.length;
      else if (event.key === 'down' && this.backups.length) this.backupIndex = (this.backupIndex + 1) % this.backups.length;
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

    if (event.key === 'up' || event.key === 'wheel-up') {
      if (this.chapters.length > 0) {
        this.selectedIndex = (this.selectedIndex - 1 + this.chapters.length) % this.chapters.length;
      }
    } else if (event.key === 'down' || event.key === 'wheel-down') {
      if (this.chapters.length > 0) {
        this.selectedIndex = (this.selectedIndex + 1) % this.chapters.length;
      }
    } else if (event.key === 'enter') {
      if (this.chapters.length > 0 && this.chapters[this.selectedIndex]) {
        this.onEditChapter(this.story, this.chapters[this.selectedIndex]);
      } else {
        this.onNewChapter(this.story);
      }
    }
  }
}
