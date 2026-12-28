import { TerminalAdapter } from '../platform/terminal/terminal-adapter';
import { FooterComponent } from '../platform/terminal/components/footer';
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
import { applyRuntimeGraphicsProbe, detectTerminalName, detectTruecolor } from '../platform/terminal/diagnostics/terminal-diagnostics';
import { getTerminalGraphics } from '../platform/terminal/graphics/terminal-capabilities';
import { LocalStore } from '../infrastructure/persistence/local-store';
import { applyRuntimeSettings } from '../infrastructure/persistence/settings-runtime';
import { metrics } from '../infrastructure/observability/metrics-service';
import { ImageService } from '../infrastructure/images/image-service';
import { resolveViewport } from '../platform/terminal/layout/viewport';
import { truncate } from '../shared/utils/ansi';
import { isDeveloperBuild } from '../shared/config/build-flavor';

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
  private lastTransitionPerf = performance.now();
  private autoUpdateTimer: ReturnType<typeof setInterval> | null = null;
  private updateCheckInFlight = false;

  private paletteCommands = [
    { label: '1. Buscar novelas', action: () => this.openSearch() },
    { label: '2. Biblioteca', action: () => this.openLibrary() },
    { label: '3. Notificaciones', action: () => this.openNotifications() },
    { label: '4. Mis historias', action: () => this.openMyStories() },
    { label: '5. Crear historia', action: () => this.openCreateStory() },
    { label: '6. Mi perfil', action: () => this.openProfile() },
    { label: '7. Configuración', action: () => this.openSettings() },
    { label: '8. Actualizaciones', action: () => this.openUpdates() },
    ...(isDeveloperBuild() ? [{ label: '9. Monitorización (DEV)', action: () => this.openMonitoring() }] : []),
    { label: 'Cerrar sesión', action: () => this.logout() },
    { label: 'Salir de Wattpad CLI', action: () => this.shutdown() },
  ];

  constructor() {
    this.nav = new NavigationManager(
      () => this.requestRender(),
      () => this.handleViewTransition()
    );
  }

  /** Sincroniza el estado real observable (terminal, conexión, caché) con métricas. */
  private syncMetricsSnapshot(altBufferActive: boolean = process.stdout.isTTY === true): void {
    if (!isDeveloperBuild()) return;
    try {
      const dims = TerminalAdapter.getDimensions();
      const graphics = getTerminalGraphics();
      const truecolor = detectTruecolor();
      metrics.updateTerminalSnapshot({
        terminalName: detectTerminalName(),
        platform: `${process.platform} ${process.arch}`,
        columns: dims.columns,
        rows: dims.rows,
        trueColor: truecolor.value === true,
        protocol: graphics.protocol,
        mouseEnabled: TerminalAdapter.isMouseEnabled(),
        altBufferActive,
      });
      metrics.setConnectionStatus(SessionManager.getStatus());
      metrics.setCacheSizeBytes(ImageService.getCacheStats().bytes);
    } catch {
      // Las métricas nunca deben impedir el arranque ni la navegación.
    }
  }

  private startAutoUpdateSchedule(): void {
    if (!env.UPDATE_CHECK_ENABLED) return;
    const settings = LocalStore.loadSettings();
    if (settings.autoUpdates) this.runAutoUpdateCheck(false);
    // El servicio respeta el intervalo guardado mediante su caché persistente;
    // este latido solo comprueba si toca volver a consultar GitHub.
    this.autoUpdateTimer = setInterval(() => {
      if (!this.isRunning) return;
      const current = LocalStore.loadSettings();
      if (!current.autoUpdates) return;
      this.runAutoUpdateCheck(false);
    }, 60_000);
    if (typeof this.autoUpdateTimer.unref === 'function') this.autoUpdateTimer.unref();
  }

  private runAutoUpdateCheck(force: boolean): void {
    if (!env.UPDATE_CHECK_ENABLED || this.updateCheckInFlight) return;
    const settings = LocalStore.loadSettings();
    this.updateCheckInFlight = true;
    void UpdateService.checkForUpdate({
      force,
      channel: settings.updateChannel,
      intervalHours: settings.updateCheckIntervalHours,
    }).then((result) => {
      if (!this.isRunning) return;
      if (result.success && result.updateAvailable) {
        this.updateNotice = result;
        this.requestRender();
      } else if (result.success && !result.updateAvailable && this.updateNotice) {
        // La versión instalada ya está al día según la última comprobación real.
        this.updateNotice = null;
        this.showUpdateNotes = false;
        this.requestRender();
      }
    }).finally(() => {
      this.updateCheckInFlight = false;
    });
  }

  private afterSettingsChanged(): void {
    const settings = LocalStore.loadSettings();
    applyRuntimeSettings(settings);
    this.syncMetricsSnapshot();
    if (settings.autoUpdates) this.runAutoUpdateCheck(false);
    this.requestRender();
  }

  public async start(): Promise<void> {
    this.isRunning = true;

    const initialSettings = LocalStore.loadSettings();
    applyRuntimeSettings(initialSettings);

    // Antes de entrar al buffer alternativo se consulta al propio emulador.
    // Si confirma SIXEL se usa; si lo niega, se evita enviar secuencias a ciegas.
    await applyRuntimeGraphicsProbe();

    TerminalAdapter.enterAltBuffer();
    TerminalAdapter.clearScreen();

    // Registrar escucha centralizada de redimensionamiento de ventana
    TerminalAdapter.onResize(() => this.handleResize());

    // Comprobar si existe una sesión válida previamente guardada
    const hasSession = await SessionManager.init();
    this.syncMetricsSnapshot(true);

    if (hasSession) {
      await this.nav.setRoot(this.createMainMenuView());
    } else {
      await this.nav.setRoot(this.createWelcomeView());
    }

    KeyboardListener.start(this.handleKeyPress);
    this.handleViewTransition();
    this.startAutoUpdateSchedule();
  }

  public shutdown(): void {
    this.isRunning = false;
    if (this.autoUpdateTimer) {
      clearInterval(this.autoUpdateTimer);
      this.autoUpdateTimer = null;
    }
    try { metrics.flushSync(); } catch {}
    KeyboardListener.stop();
    TerminalAdapter.removeResizeListener();
    TerminalAdapter.exitAltBuffer();
    TerminalAdapter.showCursor();
    process.exit(0);
  }

  private handleResize(): void {
    if (!this.isRunning) return;
    if (this.isRendering) metrics.recordCounter('staleRendersDiscarded');
    metrics.recordCounter('resizeEvents');
    this.syncMetricsSnapshot();
    AnsiRenderer.reset();
    TerminalAdapter.clearScreen();
    this.requestRender();
  }

  private handleViewTransition(): void {
    if (!this.isRunning) return;
    this.transitionSeq += 1;
    const active = this.nav.getActiveView();
    const now = performance.now();
    metrics.recordUx({
      category: 'navigation',
      name: active?.id || 'unknown',
      durationMs: Math.max(0, now - this.lastTransitionPerf),
    });
    this.lastTransitionPerf = now;
    metrics.recordCounter('navigationEvents');
    if (active instanceof MainMenuView) active.refreshStats();
    this.syncMetricsSnapshot(true);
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
    const renderStarted = performance.now();
    let activeViewId: string | null = null;
    try {
      const width = TerminalAdapter.getWidth();
      const height = TerminalAdapter.getHeight();
      const activeView = this.nav.getActiveView();

      if (!activeView) return;
      activeViewId = activeView.id;

      let lines = activeView.render(width, height);

      if (this.updateNotice?.updateAvailable) {
        const release = this.updateNotice.release;
        const notice = [
          `  ${COLORS.WARNING}● Nueva versión disponible: v${this.updateNotice.latestVersion}${COLORS.RESET}  ${COLORS.TEXT_MUTED}[U detalles · wattpad /update para actualizar]${COLORS.RESET}`,
        ];
        if (this.showUpdateNotes && release?.body) {
          notice.push(`  ${COLORS.TEXT_MUTED}${truncate(release.body.split(/\r?\n/).filter(Boolean).slice(0, 5).join(' · '), Math.max(20, width - 4))}${COLORS.RESET}`);
        }
        lines = this.overlayBanner(lines, notice, width, height);
      }

      // Si la paleta Ctrl+P está abierta, superponer diálogo
      if (this.isPaletteOpen) {
        lines = this.renderCommandPalette(width, height);
      }

      AnsiRenderer.render(lines, this.isPaletteOpen ? [] : activeView.getGraphics?.() ?? []);
    } catch (error) {
      metrics.recordCounter('renderErrors');
      metrics.recordError({
        module: 'render',
        operation: activeViewId || 'render',
        level: 'ERROR',
        message: error instanceof Error ? error.message : 'Error de renderizado desconocido.',
        errorType: 'render-failed',
      });
      throw error;
    } finally {
      if (activeViewId) {
        metrics.recordUx({
          category: 'render',
          name: activeViewId,
          durationMs: Math.max(0, performance.now() - renderStarted),
        });
      }
      this.isRendering = false;
      if (this.renderPending) {
        this.renderPending = false;
        this.requestRender();
      }
    }
  }

  /** Inserta un aviso sobre el cuerpo sin alterar el número exacto de filas del marco. */
  private overlayBanner(lines: string[], banner: string[], width: number, height: number): string[] {
    const frameRows = resolveViewport(width, height).frameRows;
    const frame = lines.slice(0, frameRows);
    while (frame.length < frameRows) frame.push('');
    const footerRows = FooterComponent.render([], width, height).length;
    const bodyEnd = Math.max(0, frame.length - footerRows);
    const bannerLines = banner.slice(0, Math.max(1, bodyEnd));
    const keptBodyRows = Math.max(0, bodyEnd - bannerLines.length);
    const footer = frame.slice(bodyEnd);
    return [...frame.slice(0, keptBodyRows), ...bannerLines, ...footer].slice(0, frameRows);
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

    if (event.key.toLowerCase() === 'u' && !event.ctrl && !event.mouse && this.updateNotice?.updateAvailable) {
      this.showUpdateNotes = !this.showUpdateNotes;
      this.requestRender();
      return;
    }

    if (this.isPaletteOpen) {
      if (event.key === 'escape') {
        this.isPaletteOpen = false;
        this.requestRender();
      } else if (event.key === 'up' || event.key === 'wheel-up') {
        this.paletteIndex = (this.paletteIndex - (event.key === 'wheel-up' ? 3 : 1) + this.paletteCommands.length) % this.paletteCommands.length;
        this.requestRender();
      } else if (event.key === 'down' || event.key === 'wheel-down') {
        this.paletteIndex = (this.paletteIndex + (event.key === 'wheel-down' ? 3 : 1)) % this.paletteCommands.length;
        this.requestRender();
      } else if (event.key === 'home') {
        this.paletteIndex = 0;
        this.requestRender();
      } else if (event.key === 'end') {
        this.paletteIndex = this.paletteCommands.length - 1;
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

  private renderCommandPalette(width: number, height: number): string[] {
    const frameRows = resolveViewport(width, height).frameRows;
    const title = `  ${COLORS.ORANGE_BG}${COLORS.TEXT_MAIN} PALETA DE COMANDOS (Ctrl+P) ${COLORS.RESET} ${COLORS.TEXT_DIM}[Esc para cerrar]${COLORS.RESET}`;
    const hint = `  ${COLORS.TEXT_DIM}↑↓ Navegar · Enter Ejecutar · Esc Cerrar${COLORS.RESET}`;
    const visibleRows = Math.max(1, frameRows - 3);
    const total = this.paletteCommands.length;
    const start = Math.max(0, Math.min(Math.max(0, total - visibleRows), this.paletteIndex - Math.floor(visibleRows / 2)));
    const entries: string[] = [];
    for (let idx = start; idx < Math.min(total, start + visibleRows); idx++) {
      const cmd = this.paletteCommands[idx]!;
      const isSel = idx === this.paletteIndex;
      const pointer = isSel ? `${COLORS.ORANGE}❯${COLORS.RESET} ` : '  ';
      const labelStyle = isSel ? `${COLORS.BOLD}${COLORS.ORANGE}` : COLORS.TEXT_MAIN;
      entries.push(`  ${pointer}${labelStyle}${cmd.label}${COLORS.RESET}`);
    }
    const lines = [title, ...entries];
    if (lines.length < frameRows - 1) lines.push('');
    lines.push(hint);
    while (lines.length < frameRows) lines.push('');
    return lines.slice(0, frameRows);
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
      else if (screen === 'monitoring') this.openMonitoring();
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
        kind: 'cover',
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
    this.nav.pushView(new SettingsView(() => {
      this.nav.popView();
      this.afterSettingsChanged();
    }));
  }

  public openUpdates(): void {
    this.nav.pushView(new UpdatesView(
      () => this.nav.popView(),
      () => this.requestRender(),
    ));
  }

  public openMonitoring(): void {
    if (!isDeveloperBuild()) return;
    void import('../features/monitoring/views/monitoring-view').then(({ MonitoringView }) => {
      if (!this.isRunning) return;
      this.nav.pushView(new MonitoringView(() => this.nav.popView()));
    });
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
