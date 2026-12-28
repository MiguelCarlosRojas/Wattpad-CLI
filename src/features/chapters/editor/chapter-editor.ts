import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { ChapterMetadata } from '../../../shared/types/chapter.types';
import { ChapterService } from '../chapter-service';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS } from '../../../shared/constants/colors.constants';
import { countWords } from '../../../shared/utils/string-utils';
import { truncate } from '../../../shared/utils/ansi';
import { composeViewFrame, isScrollKey, resolveViewport, ScrollState } from '../../../platform/terminal/layout/viewport';
import { LocalStore } from '../../../infrastructure/persistence/local-store';

export class ChapterEditor implements ViewInterface {
  public id = 'chapter-editor' as const;
  private storyTitle: string;
  private chapter: ChapterMetadata;
  private lines: string[] = [''];
  private cursorRow = 0;
  private cursorCol = 0;
  private isPreview = false;
  private previewScroll = new ScrollState();
  private lastBodyRows = 8;
  private isSaved = true;
  private autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private autoSaveSeconds: number;

  private onExit: () => void;

  constructor(storyTitle: string, chapter: ChapterMetadata, initialContent: string, onExit: () => void) {
    this.storyTitle = storyTitle;
    this.chapter = chapter;
    this.onExit = onExit;
    this.autoSaveSeconds = Math.min(300, Math.max(5, LocalStore.loadSettings().autoSaveIntervalSeconds));

    if (initialContent) {
      this.lines = initialContent.split('\n');
    }
    if (this.lines.length === 0) {
      this.lines = [''];
    }

  }

  private scheduleAutosave(): void {
    if (this.autoSaveTimer) clearTimeout(this.autoSaveTimer);
    this.autoSaveTimer = setTimeout(() => {
      this.autoSaveTimer = null;
      if (!this.isSaved) this.saveCurrent();
    }, this.autoSaveSeconds * 1000);
    this.autoSaveTimer.unref?.();
  }

  private clearAutosave(): void {
    if (this.autoSaveTimer) clearTimeout(this.autoSaveTimer);
    this.autoSaveTimer = null;
  }

  private saveCurrent(): void {
    this.clearAutosave();
    const content = this.lines.join('\n');
    ChapterService.saveChapter(this.storyTitle, this.chapter, content);
    this.isSaved = true;
  }

  public onLeave(): void {
    if (!this.isSaved) this.saveCurrent();
    this.clearAutosave();
  }

  public render(width: number, height: number): string[] {
    const viewport = resolveViewport(width, height);
    const { compact } = viewport;
    const user = SessionManager.getUsername();

    const fullContent = this.lines.join('\n');
    const words = countWords(fullContent);
    const chars = fullContent.length;
    const saveStatus = this.isSaved ? `${COLORS.SUCCESS}● Guardado${COLORS.RESET}` : `${COLORS.WARNING}○ Sin guardar${COLORS.RESET}`;

    const top: string[] = [
      ...HeaderComponent.render({ width, connectedUser: user, height }),
      `  ${COLORS.BOLD}${COLORS.ORANGE}Editor de Capítulos${COLORS.RESET} · ${COLORS.TEXT_MAIN}${truncate(this.storyTitle, Math.max(10, Math.floor(width / 3)))}${COLORS.RESET} / ${COLORS.BOLD}${truncate(this.chapter.title, Math.max(10, Math.floor(width / 3)))}${COLORS.RESET}`,
      `  ${COLORS.TEXT_MUTED}Palabras:${COLORS.RESET} ${words} · ${COLORS.TEXT_MUTED}Caracteres:${COLORS.RESET} ${chars} · ${saveStatus}${compact ? '' : ` · ${COLORS.TEXT_DIM}Autoguardado: ${this.autoSaveSeconds}s${COLORS.RESET}`}`,
    ];
    if (!compact) top.push('');
    const footer = FooterComponent.render(
      ['↑↓←→ Mover cursor', 'PgUp/PgDn', 'Ctrl+S Guardar', 'Ctrl+P Previsualizar', 'Esc Guardar y Salir'],
      width,
      height,
    );
    const bodyRows = Math.max(1, viewport.frameRows - top.length - footer.length);
    this.lastBodyRows = bodyRows;
    const body: string[] = [];

    if (this.isPreview) {
      body.push(`  ${COLORS.BOLD}${COLORS.INFO}[ Vista Previa del Capítulo ]${COLORS.RESET}`);
      body.push('');
      const previewLines = this.lines.map((l) => `    ${COLORS.TEXT_MAIN}${l}${COLORS.RESET}`);
      this.previewScroll.update(previewLines.length + 2, bodyRows);
      body.length = 0;
      const content = [`  ${COLORS.BOLD}${COLORS.INFO}[ Vista Previa del Capítulo ]${COLORS.RESET}`, '', ...previewLines];
      body.push(...content.slice(this.previewScroll.offset, this.previewScroll.offset + bodyRows));
    } else {
      // Área de edición: el cursor siempre permanece visible dentro del cuerpo.
      const editorHeight = Math.max(1, bodyRows);
      const startRow = Math.max(0, Math.min(
        this.cursorRow - Math.floor(editorHeight / 2),
        Math.max(0, this.lines.length - editorHeight),
      ));
      const endRow = Math.min(this.lines.length, startRow + editorHeight);

      for (let r = startRow; r < endRow; r++) {
        const lineText = this.lines[r] || '';
        const lineNum = String(r + 1).padStart(3, ' ');
        const isCurrentLine = r === this.cursorRow;
        const linePrefix = isCurrentLine ? `${COLORS.ORANGE}${lineNum} │ ${COLORS.RESET}` : `${COLORS.TEXT_DIM}${lineNum} │ ${COLORS.RESET}`;

        if (isCurrentLine) {
          const before = lineText.slice(0, this.cursorCol);
          const cursorChar = lineText.slice(this.cursorCol, this.cursorCol + 1) || ' ';
          const after = lineText.slice(this.cursorCol + 1);
          body.push(`  ${linePrefix}${before}${COLORS.INVERSE}${cursorChar}${COLORS.RESET}${after}`);
        } else {
          body.push(`  ${linePrefix}${lineText}`);
        }
      }
    }

    return composeViewFrame({ width, height, header: top, body, footer, fill: true });
  }

  public handleKey(event: KeyPressEvent): void {
    // Escape: Guardar si hay cambios y salir
    if (event.key === 'escape') {
      if (!this.isSaved) this.saveCurrent();
      this.onExit();
      return;
    }

    // Ctrl+S: Guardar manual
    if (event.ctrl && event.key.toLowerCase() === 's') {
      this.saveCurrent();
      return;
    }

    // Ctrl+P: Alternar previsualización
    if (event.ctrl && event.key.toLowerCase() === 'p') {
      this.isPreview = !this.isPreview;
      return;
    }

    if (this.isPreview) {
      if (isScrollKey(event.key)) {
        this.previewScroll.handleKey(event.key);
        return;
      }
      this.isPreview = false;
      return;
    }

    // Rueda y PageUp/PageDown/Home/End desplazan el cursor por el documento.
    if (isScrollKey(event.key)) {
      const page = Math.max(1, this.lastBodyRows - 1);
      if (event.key === 'up' || event.key === 'wheel-up') {
        this.cursorRow = Math.max(0, this.cursorRow - (event.key === 'wheel-up' ? 3 : 1));
      } else if (event.key === 'down' || event.key === 'wheel-down') {
        this.cursorRow = Math.min(this.lines.length - 1, this.cursorRow + (event.key === 'wheel-down' ? 3 : 1));
      } else if (event.key === 'pageup') {
        this.cursorRow = Math.max(0, this.cursorRow - page);
      } else if (event.key === 'pagedown') {
        this.cursorRow = Math.min(this.lines.length - 1, this.cursorRow + page);
      } else if (event.key === 'home') {
        this.cursorCol = 0;
        return;
      } else if (event.key === 'end') {
        this.cursorCol = this.lines[this.cursorRow]?.length ?? 0;
        return;
      }
      this.cursorCol = Math.min(this.cursorCol, this.lines[this.cursorRow]?.length ?? 0);
      return;
    }

    // Flechas de navegación del cursor
    if (event.key === 'up') {
      if (this.cursorRow > 0) {
        this.cursorRow--;
        this.cursorCol = Math.min(this.cursorCol, this.lines[this.cursorRow].length);
      }
      return;
    }
    if (event.key === 'down') {
      if (this.cursorRow < this.lines.length - 1) {
        this.cursorRow++;
        this.cursorCol = Math.min(this.cursorCol, this.lines[this.cursorRow].length);
      }
      return;
    }
    if (event.key === 'left') {
      if (this.cursorCol > 0) {
        this.cursorCol--;
      } else if (this.cursorRow > 0) {
        this.cursorRow--;
        this.cursorCol = this.lines[this.cursorRow].length;
      }
      return;
    }
    if (event.key === 'right') {
      if (this.cursorCol < this.lines[this.cursorRow].length) {
        this.cursorCol++;
      } else if (this.cursorRow < this.lines.length - 1) {
        this.cursorRow++;
        this.cursorCol = 0;
      }
      return;
    }

    // Enter: nueva línea
    if (event.key === 'enter') {
      const curLine = this.lines[this.cursorRow];
      const before = curLine.slice(0, this.cursorCol);
      const after = curLine.slice(this.cursorCol);
      this.lines[this.cursorRow] = before;
      this.lines.splice(this.cursorRow + 1, 0, after);
      this.cursorRow++;
      this.cursorCol = 0;
      this.isSaved = false;
      this.scheduleAutosave();
      return;
    }

    // Backspace: borrar
    if (event.key === 'backspace') {
      const curLine = this.lines[this.cursorRow];
      if (this.cursorCol > 0) {
        this.lines[this.cursorRow] = curLine.slice(0, this.cursorCol - 1) + curLine.slice(this.cursorCol);
        this.cursorCol--;
        this.isSaved = false;
        this.scheduleAutosave();
      } else if (this.cursorRow > 0) {
        const prevLine = this.lines[this.cursorRow - 1];
        const newCol = prevLine.length;
        this.lines[this.cursorRow - 1] = prevLine + curLine;
        this.lines.splice(this.cursorRow, 1);
        this.cursorRow--;
        this.cursorCol = newCol;
        this.isSaved = false;
        this.scheduleAutosave();
      }
      return;
    }

    // Caracteres imprimibles
    if (event.key.length === 1 && !event.ctrl && !event.alt) {
      const curLine = this.lines[this.cursorRow];
      this.lines[this.cursorRow] = curLine.slice(0, this.cursorCol) + event.key + curLine.slice(this.cursorCol);
      this.cursorCol++;
      this.isSaved = false;
      this.scheduleAutosave();
    }
  }
}
