import { TerminalAdapter } from '../platform/terminal/terminal-adapter';
import { AnsiRenderer } from '../platform/terminal/renderer/ansi-renderer';
import { KeyboardListener } from '../platform/terminal/keyboard/keyboard-listener';
import { NavigationManager } from './navigation';
import { SessionManager } from '../auth/session/session-manager';
import { WelcomeView } from '../auth/login/welcome-view';
import { LoginView } from '../auth/login/login-view';
import { RegisterView } from '../auth/register/register-view';
import { MainMenuView } from './main-menu-view';
import { SearchView } from '../features/search/views/search-view';
import { StoryDetailView } from '../features/search/views/story-detail-view';
import { InboxView } from '../features/inbox/views/inbox-view';
import { ConversationView } from '../features/inbox/views/conversation-view';
import { LibraryView } from '../features/library/views/library-view';
import { CreateStoryWizard } from '../features/create-story/views/create-story-wizard';
import { MyStoriesView } from '../features/my-stories/views/my-stories-view';
import { StoryManageView } from '../features/my-stories/views/story-manage-view';
import { ChapterListView } from '../features/chapters/views/chapter-list-view';
import { ChapterEditor } from '../features/chapters/editor/chapter-editor';
import { ChapterService } from '../features/chapters/chapter-service';
import { StoryMetadata } from '../shared/types/story.types';
import { ChapterMetadata } from '../shared/types/chapter.types';
import { SearchResultItem } from '../shared/types/search.types';
import { InboxConversation } from '../shared/types/inbox.types';
import { KeyPressEvent } from '../shared/types/navigation.types';
import { COLORS } from '../shared/constants/colors.constants';
import { UpdateService, UpdateCheckResult } from '../infrastructure/update/update-service';
import { env } from '../shared/config/env.config';

export class AppShell {
  private nav: NavigationManager;
  private isRunning: boolean = false;
  private isPaletteOpen: boolean = false;
  private paletteIndex: number = 0;
  private isRendering: boolean = false;
  private renderPending: boolean = false;
  private updateNotice: UpdateCheckResult | null = null;
  private showUpdateNotes = false;

  private paletteCommands = [
    { label: '1. Buscar novelas', action: () => this.openSearch() },
    { label: '2. Buzón', action: () => this.openInbox() },
    { label: '3. Biblioteca', action: () => this.openLibrary() },
    { label: '4. Crear historia', action: () => this.openCreateStory() },
    { label: '5. Mis historias', action: () => this.openMyStories() },
    { label: 'Cerrar sesión', action: () => this.logout() },
    { label: 'Salir de Wattpad CLI', action: () => this.shutdown() },
  ];

  constructor() {
    this.nav = new NavigationManager(
      () => this.requestRender(),
      () => this.handleViewTransition()
    );
  }

  public async start(): Promise<void> {
    this.isRunning = true;
    TerminalAdapter.enterAltBuffer();
    TerminalAdapter.clearScreen();

    // Registrar escucha centralizada de redimensionamiento de ventana
    TerminalAdapter.onResize(() => this.handleResize());

    // Comprobar si existe una sesión válida previamente guardada
    const hasSession = await SessionManager.init();

    if (hasSession) {
      await this.nav.setRoot(this.createMainMenuView());
    } else {
      await this.nav.setRoot(this.createWelcomeView());
    }

    KeyboardListener.start(this.handleKeyPress);
    this.handleViewTransition();
    if (env.UPDATE_CHECK_ENABLED) {
      void UpdateService.checkForUpdate().then((result) => {
        if (!this.isRunning || !result.success || !result.updateAvailable) return;
        this.updateNotice = result;
        this.requestRender();
      });
    }
  }

  public shutdown(): void {
    this.isRunning = false;
    KeyboardListener.stop();
    TerminalAdapter.removeResizeListener();
    TerminalAdapter.exitAltBuffer();
    TerminalAdapter.showCursor();
    process.exit(0);
  }

  private handleResize(): void {
    if (!this.isRunning) return;
    AnsiRenderer.reset();
    TerminalAdapter.clearScreen();
    this.requestRender();
  }

  private handleViewTransition(): void {
    if (!this.isRunning) return;
    AnsiRenderer.reset();
    TerminalAdapter.clearScreen();
    this.requestRender();
  }

  private requestRender(): void {
    if (!this.isRunning) return;

    if (this.isRendering) {
      this.renderPending = true;
      return;
    }

    this.isRendering = true;
    try {
      const width = TerminalAdapter.getWidth();
      const height = TerminalAdapter.getHeight();
      const activeView = this.nav.getActiveView();

      if (!activeView) return;

      let lines = activeView.render(width, height);

      if (this.updateNotice?.updateAvailable) {
        const release = this.updateNotice.release;
        const notice = [
          `  ${COLORS.WARNING}● Nueva versión disponible: v${this.updateNotice.latestVersion}${COLORS.RESET}  ${COLORS.TEXT_MUTED}[U detalles · wattpad /update para actualizar]${COLORS.RESET}`,
        ];
        if (this.showUpdateNotes && release?.body) {
          notice.push(`  ${COLORS.TEXT_MUTED}${release.body.split(/\r?\n/).filter(Boolean).slice(0, 5).join(' · ').slice(0, Math.max(20, width - 4))}${COLORS.RESET}`);
        }
        lines.splice(Math.max(0, lines.length - 4), 0, ...notice);
      }

      // Si la paleta Ctrl+P está abierta, superponer diálogo
      if (this.isPaletteOpen) {
        lines = this.renderCommandPalette(lines, width);
      }

      AnsiRenderer.render(lines);
    } finally {
      this.isRendering = false;
      if (this.renderPending) {
        this.renderPending = false;
        this.requestRender();
      }
    }
  }

  private handleKeyPress = async (event: KeyPressEvent): Promise<void> => {
    // Ctrl + C: Salida limpia universal
    if (event.ctrl && event.key.toLowerCase() === 'c') {
      this.shutdown();
      return;
    }

    // Ctrl + P: Paleta de comandos
    if (event.ctrl && event.key.toLowerCase() === 'p') {
      this.isPaletteOpen = !this.isPaletteOpen;
      this.paletteIndex = 0;
      this.requestRender();
      return;
    }

    if (event.key.toLowerCase() === 'u' && this.updateNotice?.updateAvailable) {
      this.showUpdateNotes = !this.showUpdateNotes;
      this.requestRender();
      return;
    }

    if (this.isPaletteOpen) {
      if (event.key === 'escape') {
        this.isPaletteOpen = false;
        this.requestRender();
      } else if (event.key === 'up') {
        this.paletteIndex = (this.paletteIndex - 1 + this.paletteCommands.length) % this.paletteCommands.length;
        this.requestRender();
      } else if (event.key === 'down') {
        this.paletteIndex = (this.paletteIndex + 1) % this.paletteCommands.length;
        this.requestRender();
      } else if (event.key === 'enter') {
        const cmd = this.paletteCommands[this.paletteIndex];
        this.isPaletteOpen = false;
        if (cmd) cmd.action();
      }
      return;
    }

    const activeView = this.nav.getActiveView();
    if (activeView) {
      await activeView.handleKey(event);
      this.requestRender();
    }
  };

  private renderCommandPalette(lines: string[], width: number): string[] {
    const paletteBox = [
      `  ${COLORS.ORANGE_BG}${COLORS.TEXT_MAIN} PALETA DE COMANDOS (Ctrl+P) ${COLORS.RESET} ${COLORS.TEXT_DIM}[Esc para cerrar]${COLORS.RESET}`,
      '',
    ];

    this.paletteCommands.forEach((cmd, idx) => {
      const isSel = idx === this.paletteIndex;
      const pointer = isSel ? `${COLORS.ORANGE}❯${COLORS.RESET} ` : '  ';
      const labelStyle = isSel ? `${COLORS.BOLD}${COLORS.ORANGE}` : COLORS.TEXT_MAIN;
      paletteBox.push(`  ${pointer}${labelStyle}${cmd.label}${COLORS.RESET}`);
    });

    paletteBox.push('');

    // Insertar encima del pie
    const at = Math.max(2, lines.length - paletteBox.length - 3);
    lines.splice(at, 0, ...paletteBox);
    return lines;
  }

  // === FACTORÍAS DE VISTAS ===

  private createWelcomeView(): WelcomeView {
    return new WelcomeView((option) => {
      if (option === 'login') {
        this.nav.pushView(this.createLoginView());
      } else if (option === 'register') {
        this.nav.pushView(this.createRegisterView());
      } else if (option === 'exit') {
        this.shutdown();
      }
    });
  }

  private createLoginView(): LoginView {
    return new LoginView(
      () => {
        // Al iniciar sesión con éxito, abrir Menú Principal de forma limpia
        this.nav.setRoot(this.createMainMenuView());
      },
      () => {
        this.nav.popView();
      },
      () => this.requestRender()
    );
  }

  private createRegisterView(): RegisterView {
    return new RegisterView(
      () => {
        this.nav.setRoot(this.createMainMenuView());
      },
      () => {
        this.nav.popView();
      },
      () => this.requestRender()
    );
  }

  private createMainMenuView(): MainMenuView {
    return new MainMenuView((screen) => {
      if (screen === 'search') this.openSearch();
      else if (screen === 'inbox') this.openInbox();
      else if (screen === 'library') this.openLibrary();
      else if (screen === 'create-story') this.openCreateStory();
      else if (screen === 'my-stories') this.openMyStories();
    });
  }

  public openSearch(): void {
    const view = new SearchView(
      (story: SearchResultItem) => {
        this.nav.pushView(new StoryDetailView(story, () => this.nav.popView()));
      },
      () => this.nav.popView()
    );
    this.nav.pushView(view);
  }

  public openInbox(): void {
    const view = new InboxView(
      (conv: InboxConversation) => {
        this.nav.pushView(new ConversationView(conv, () => this.nav.popView()));
      },
      () => this.nav.popView()
    );
    this.nav.pushView(view);
  }

  public openLibrary(): void {
    const view = new LibraryView(() => this.nav.popView());
    this.nav.pushView(view);
  }

  public openCreateStory(): void {
    const view = new CreateStoryWizard(
      () => {
        // Al terminar, ir a Mis Historias
        this.openMyStories();
      },
      () => this.nav.popView()
    );
    this.nav.pushView(view);
  }

  public openMyStories(): void {
    const view = new MyStoriesView(
      (story: StoryMetadata) => {
        this.openStoryManage(story);
      },
      () => this.nav.popView()
    );
    this.nav.pushView(view);
  }

  public openStoryManage(story: StoryMetadata): void {
    const view = new StoryManageView(
      story,
      (st: StoryMetadata) => this.openChapters(st),
      (st: StoryMetadata) => this.writeNewChapter(st),
      () => this.nav.popView()
    );
    this.nav.pushView(view);
  }

  public openChapters(story: StoryMetadata): void {
    const view = new ChapterListView(
      story,
      (st, chapter) => this.editChapter(st, chapter),
      (st) => this.writeNewChapter(st),
      () => this.nav.popView()
    );
    this.nav.pushView(view);
  }

  public editChapter(story: StoryMetadata, chapter: ChapterMetadata): void {
    const content = ChapterService.getChapterContent(chapter.filePath);
    const editor = new ChapterEditor(story.title, chapter, content, () => this.nav.popView());
    this.nav.pushView(editor);
  }

  public writeNewChapter(story: StoryMetadata): void {
    const newChap = ChapterService.createNewChapter(story.title || story.id, `Capítulo ${story.totalChapters + 1}`);
    story.totalChapters++;
    this.editChapter(story, newChap);
  }

  public logout(): void {
    SessionManager.logout();
    this.nav.setRoot(this.createWelcomeView());
  }
}
