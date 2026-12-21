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
import { StoryReaderView } from '../features/search/views/story-reader-view';
import { InboxView } from '../features/inbox/views/inbox-view';
import { NotificationsView } from '../features/inbox/views/notifications-view';
import { ProfileView } from '../features/account/views/profile-view';
import { SettingsView } from '../features/settings/views/settings-view';
import { UpdatesView } from '../features/updates/views/updates-view';
import { LibraryView } from '../features/library/views/library-view';
import { CreateStoryWizard } from '../features/create-story/views/create-story-wizard';
import { MyStoriesView } from '../features/my-stories/views/my-stories-view';
import { StoryManageView } from '../features/my-stories/views/story-manage-view';
import { ImagePreviewView, ImagePreviewSource } from '../features/images/image-preview-view';
import { StoryService } from '../features/my-stories/story-service';
import { ChapterListView } from '../features/chapters/views/chapter-list-view';
import { ChapterEditor } from '../features/chapters/editor/chapter-editor';
import { ChapterService } from '../features/chapters/chapter-service';
import { StoryMetadata } from '../shared/types/story.types';
import { ChapterMetadata } from '../shared/types/chapter.types';
import { SearchResultItem } from '../shared/types/search.types';
import { KeyPressEvent } from '../shared/types/navigation.types';
import { COLORS } from '../shared/constants/colors.constants';
import { UpdateService, UpdateCheckResult } from '../infrastructure/update/update-service';
import { env } from '../shared/config/env.config';
import { applyRuntimeGraphicsProbe } from '../platform/terminal/diagnostics/terminal-diagnostics';

export class AppShell {
  private nav: NavigationManager;
  private isRunning: boolean = false;
  private isPaletteOpen: boolean = false;
  private paletteIndex: number = 0;
  private isRendering: boolean = false;
  private renderPending: boolean = false;
  private updateNotice: UpdateCheckResult | null = null;
  private showUpdateNotes = false;
  private transitionSeq = 0;

  private paletteCommands = [
    { label: '1. Buscar novelas', action: () => this.openSearch() },
    { label: '2. Biblioteca', action: () => this.openLibrary() },
    { label: '3. Notificaciones', action: () => this.openNotifications() },
    { label: '4. Mis historias', action: () => this.openMyStories() },
    { label: '5. Crear historia', action: () => this.openCreateStory() },
    { label: '6. Mi perfil', action: () => this.openProfile() },
    { label: '7. Configuración', action: () => this.openSettings() },
    { label: '8. Actualizaciones', action: () => this.openUpdates() },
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

    // Antes de entrar al buffer alternativo se consulta al propio emulador.
    // Si confirma SIXEL se usa; si lo niega, se evita enviar secuencias a ciegas.
    await applyRuntimeGraphicsProbe();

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
    this.transitionSeq += 1;
    const active = this.nav.getActiveView();
    if (active instanceof MainMenuView) active.refreshStats();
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

      AnsiRenderer.render(lines, this.isPaletteOpen ? [] : activeView.getGraphics?.() ?? []);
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

    if (event.key.toLowerCase() === 'u' && !event.mouse && this.updateNotice?.updateAvailable) {
      this.showUpdateNotes = !this.showUpdateNotes;
      this.requestRender();
      return;
    }

    if (this.isPaletteOpen) {
      if (event.key === 'escape') {
        this.isPaletteOpen = false;
        this.requestRender();
      } else if (event.key === 'up' || event.key === 'wheel-up') {
        this.paletteIndex = (this.paletteIndex - 1 + this.paletteCommands.length) % this.paletteCommands.length;
        this.requestRender();
      } else if (event.key === 'down' || event.key === 'wheel-down') {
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
      const beforeTransition = this.transitionSeq;
      await activeView.handleKey(event);
      // Si la vista disparó una transición de pantalla, ya se redibujó limpiamente.
      if (this.transitionSeq === beforeTransition) {
        this.requestRender();
      }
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
      else if (screen === 'notifications') this.openNotifications();
      else if (screen === 'library') this.openLibrary();
      else if (screen === 'create-story') this.openCreateStory();
      else if (screen === 'my-stories') this.openMyStories();
      else if (screen === 'profile') this.openProfile();
      else if (screen === 'settings') this.openSettings();
      else if (screen === 'updates') this.openUpdates();
      else if (screen === 'logout') this.logout();
    });
  }

  public openSearch(): void {
    const openPreview = (story: SearchResultItem, avatarUrl?: string): void => {
      this.openImagePreview({
        title: story.title,
        subtitle: `${story.authorName} (@${story.authorUsername})`,
        coverUrl: story.coverUrl,
        avatarUrl: avatarUrl || story.authorAvatarUrl,
        storyUrl: story.wattpadUrl,
      });
    };

    const view = new SearchView(
      (story: SearchResultItem) => {
        this.nav.pushView(new StoryDetailView(
          story,
          () => this.nav.pushView(new StoryReaderView(
            story.id,
            story.title,
            () => this.nav.popView(),
            () => this.requestRender(),
            (payload) => this.openImagePreview(payload),
          )),
          () => this.nav.popView(),
          (avatarUrl?: string) => openPreview(story, avatarUrl),
          () => this.requestRender(),
        ));
      },
      () => this.nav.popView(),
      (story: SearchResultItem) => openPreview(story),
      () => this.requestRender(),
    );
    this.nav.pushView(view);
  }

  public openImagePreview(source: ImagePreviewSource): void {
    this.nav.pushView(new ImagePreviewView(
      source,
      () => this.nav.popView(),
      () => this.requestRender(),
    ));
  }

  public openInbox(): void {
    const view = new InboxView(() => this.nav.popView());
    this.nav.pushView(view);
  }

  public openNotifications(): void {
    this.nav.pushView(new NotificationsView(() => this.nav.popView()));
  }

  public openProfile(): void {
    this.nav.pushView(new ProfileView(
      () => this.nav.popView(),
      () => this.requestRender(),
      (payload) => this.openImagePreview(payload),
    ));
  }

  public openSettings(): void {
    this.nav.pushView(new SettingsView(() => this.nav.popView()));
  }

  public openUpdates(): void {
    this.nav.pushView(new UpdatesView(() => this.nav.popView()));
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
      (st: StoryMetadata) => {
        if (!st.wattpadId) return;
        this.nav.pushView(new StoryReaderView(
          st.wattpadId,
          st.title,
          () => this.nav.popView(),
          () => this.requestRender(),
          (payload) => this.openImagePreview(payload),
        ));
      },
      () => this.nav.popView()
    );
    this.nav.pushView(view);
  }

  public openChapters(story: StoryMetadata): void {
    this.ensureLocalManuscript(story);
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
    this.ensureLocalManuscript(story);
    const newChap = ChapterService.createNewChapter(story.title || story.id, `Capítulo ${story.totalChapters + 1}`);
    story.totalChapters++;
    this.editChapter(story, newChap);
  }

  /** Asocia una obra remota con un manuscrito local la primera vez que se edita. */
  private ensureLocalManuscript(story: StoryMetadata): void {
    if (StoryService.getStory(story.id) || StoryService.getStory(story.title)) return;
    StoryService.updateStory({
      ...story,
      status: story.wattpadId ? 'modified' : 'local',
      localOnly: !story.wattpadId,
    });
  }

  public logout(): void {
    SessionManager.logout();
    this.nav.setRoot(this.createWelcomeView());
  }
}
