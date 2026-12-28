import { ViewInterface, KeyPressEvent, ScreenId } from '../shared/types/navigation.types';
import { HeaderComponent } from '../platform/terminal/components/header';
import { FooterComponent } from '../platform/terminal/components/footer';
import { isDeveloperBuild } from '../shared/config/build-flavor';
import { PanelComponent } from '../platform/terminal/components/panel';
import { SessionManager } from '../auth/session/session-manager';
import { LocalStore } from '../infrastructure/persistence/local-store';
import { StoryMetadata } from '../shared/types/story.types';
import { COLORS, selectionStyle } from '../shared/constants/colors.constants';
import { composeSideBySide } from '../shared/utils/layout';
import { resolveLayout, mainPanelWidth, fitLines, TerminalLayout } from '../platform/terminal/layout/terminal-layout';
import { isScrollKey, ScrollState } from '../platform/terminal/layout/viewport';
import { truncate, visibleLength } from '../shared/utils/ansi';

type NavGroup = 'EXPLORAR' | 'CREAR' | 'ACTIVIDAD' | 'CUENTA';

interface NavEntry {
  id: ScreenId;
  label: string;
  description: string;
  group: NavGroup;
  badge: string;
  badgeColor: string;
}

const GROUPS: NavGroup[] = ['EXPLORAR', 'CREAR', 'ACTIVIDAD', 'CUENTA'];

const GROUP_COLOR: Record<NavGroup, string> = {
  EXPLORAR: COLORS.INFO,
  CREAR: COLORS.ORANGE,
  ACTIVIDAD: COLORS.SUCCESS,
  CUENTA: COLORS.TEXT_MUTED,
};

/**
 * Panel principal de Wattpad CLI.
 *
 * El diseño se adapta a tres anchos reales: grande (navegación + contenido +
 * vista previa), medio (navegación + contenido) y pequeño (una columna). La
 * selección se conserva por identificador al volver de otra pantalla y tras
 * actualizar, y las operaciones destructivas piden confirmación.
 */
export class MainMenuView implements ViewInterface {
  public id = 'main-menu' as const;
  private selectedIndex = 0;
  private selectedId: ScreenId = 'search';
  private showHelp = false;
  private helpScroll = new ScrollState();
  private pendingLogout = false;
  private statusMessage = '';
  private stats = { stories: 0, chapters: 0, latest: null as StoryMetadata | null };

  private items: NavEntry[] = [
    { id: 'search', label: 'Buscar novelas', description: 'Explora Wattpad por título, género, estado y orden. Abre una historia para leerla o guardarla.', group: 'EXPLORAR', badge: 'WATTPAD', badgeColor: COLORS.SUCCESS },
    { id: 'library', label: 'Biblioteca', description: 'Tus historias guardadas en Wattpad, sincronizadas con la cuenta conectada.', group: 'EXPLORAR', badge: 'WATTPAD', badgeColor: COLORS.SUCCESS },
    { id: 'my-stories', label: 'Mis historias', description: 'Publicaciones remotas y manuscritos locales con sus capítulos y estados.', group: 'CREAR', badge: 'LOCAL + REMOTO', badgeColor: COLORS.INFO },
    { id: 'create-story', label: 'Crear historia', description: 'Crea un manuscrito local y escribe capítulos incluso sin conexión.', group: 'CREAR', badge: 'LOCAL', badgeColor: COLORS.INFO },
    { id: 'notifications', label: 'Notificaciones', description: 'Se consultan en el sitio oficial de Wattpad. La CLI no lee tu bandeja privada.', group: 'ACTIVIDAD', badge: 'NAVEGADOR', badgeColor: COLORS.WARNING },
    { id: 'updates', label: 'Actualizaciones', description: 'Comprueba GitHub Releases e instala versiones verificadas con SHA-256.', group: 'ACTIVIDAD', badge: 'GITHUB', badgeColor: COLORS.SUCCESS },
    ...(isDeveloperBuild()
      ? [{ id: 'monitoring' as const, label: 'Monitorización', description: 'Métricas internas de desarrollo: API, imágenes, UX, terminal y errores sanitizados.', group: 'ACTIVIDAD' as const, badge: 'DEV', badgeColor: COLORS.INFO }]
      : []),
    { id: 'profile', label: 'Mi perfil', description: 'Identidad, contadores y enlaces reales de la cuenta conectada.', group: 'CUENTA', badge: 'WATTPAD', badgeColor: COLORS.SUCCESS },
    { id: 'settings', label: 'Configuración', description: 'Preferencias locales de Wattpad CLI: tema, autoguardado y carpeta de documentos.', group: 'CUENTA', badge: 'LOCAL', badgeColor: COLORS.INFO },
    { id: 'logout', label: 'Cerrar sesión', description: 'Desconecta esta cuenta del dispositivo. Pide confirmación antes de actuar.', group: 'CUENTA', badge: 'SEGURO', badgeColor: COLORS.WARNING },
  ];

  constructor(private onNavigate: (screen: ScreenId) => void, autoRefresh = true) {
    if (autoRefresh) this.refreshStats();
  }

  /** Relee los datos locales sin bloquear la navegación. */
  public refreshStats(): void {
    try {
      const stories = LocalStore.loadMyStories();
      const chapters = stories.reduce((sum, story) => sum + (story.totalChapters || 0), 0);
      this.stats = { stories: stories.length, chapters, latest: stories[0] ?? null };
    } catch {
      this.stats = { stories: 0, chapters: 0, latest: null };
    }
  }

  public render(width: number, height: number): string[] {
    const layout = resolveLayout(width, height);
    this.ensureSelectionVisible();

    const header = HeaderComponent.render({ width, workingDir: process.cwd(), height });
    const footer = FooterComponent.render(this.footerHints(), width - 1, height);
    const bodyHeight = Math.max(1, height - 1 - header.length - footer.length);

    let body: string[];
    if (this.showHelp) {
      body = this.renderHelp(layout.contentWidth, bodyHeight);
    } else {
      const mainWidth = layout.showSidebar ? mainPanelWidth(layout) : layout.contentWidth;
      const mainPanel = this.renderMainPanel(Math.min(mainWidth, layout.contentWidth), bodyHeight);
      if (!layout.showSidebar) {
        body = this.renderSmall(layout.contentWidth, bodyHeight);
      } else {
        const sidebar = this.renderSidebar(layout.sidebarWidth, bodyHeight);
        let composed = composeSideBySide(sidebar, layout.sidebarWidth, mainPanel, 2);
        if (layout.showPreview) {
          const preview = this.renderPreview(layout.previewWidth, bodyHeight, layout.width, layout.height);
          composed = composeSideBySide(composed, layout.sidebarWidth + 2 + mainWidth, preview, 2);
        }
        body = composed;
      }
    }

    const all = [...header, ...fitLines(body, bodyHeight), ...footer];
    return fitLines(all, Math.max(1, height - 1));
  }

  public handleKey(event: KeyPressEvent): void {
    if (event.ctrl && event.key.toLowerCase() === 'r') {
      this.refreshStats();
      this.statusMessage = 'Datos locales actualizados.';
      return;
    }

    if (this.pendingLogout) {
      if (event.key === 'enter') {
        this.pendingLogout = false;
        this.onNavigate('logout');
      } else if (event.key === 'escape' || event.key.toLowerCase() === 'n') {
        this.pendingLogout = false;
        this.statusMessage = 'Cierre de sesión cancelado.';
      }
      return;
    }

    if (this.showHelp) {
      if (isScrollKey(event.key)) {
        this.helpScroll.handleKey(event.key);
      } else if (event.key === 'escape' || event.key === '?') {
        this.showHelp = false;
        this.helpScroll.reset();
      }
      return;
    }

    if (event.key === '?') {
      this.showHelp = true;
      this.helpScroll.reset();
      return;
    }

    if (event.key === 'up' || event.key === 'wheel-up') {
      this.moveSelection(event.key === 'wheel-up' ? -3 : -1);
    } else if (event.key === 'down' || event.key === 'wheel-down') {
      this.moveSelection(event.key === 'wheel-down' ? 3 : 1);
    } else if (event.key === 'pageup') {
      this.moveSelection(-5);
    } else if (event.key === 'pagedown') {
      this.moveSelection(5);
    } else if (event.key === 'home') {
      this.selectedIndex = 0;
      this.selectedId = this.items[0]!.id;
    } else if (event.key === 'end') {
      this.selectedIndex = this.items.length - 1;
      this.selectedId = this.items[this.selectedIndex]!.id;
    } else if (event.key === 'left') {
      this.moveGroup(-1);
    } else if (event.key === 'right') {
      this.moveGroup(1);
    } else if (event.key === 'tab') {
      this.moveGroup(1);
    } else if (event.key === 'enter') {
      this.activate();
    }
  }

  private activate(): void {
    const item = this.items[this.selectedIndex];
    if (!item) return;
    if (item.id === 'logout') {
      this.pendingLogout = true;
      this.statusMessage = '';
      return;
    }
    this.onNavigate(item.id);
  }

  private moveSelection(delta: number): void {
    const total = this.items.length;
    this.selectedIndex = (this.selectedIndex + delta + total) % total;
    this.selectedId = this.items[this.selectedIndex]!.id;
    this.statusMessage = '';
  }

  private moveGroup(direction: -1 | 1): void {
    const current = this.items[this.selectedIndex]!;
    const currentGroup = GROUPS.indexOf(current.group);
    const targetGroup = GROUPS[(currentGroup + direction + GROUPS.length) % GROUPS.length]!;
    const nextIndex = this.items.findIndex((item) => item.group === targetGroup);
    if (nextIndex >= 0) {
      this.selectedIndex = nextIndex;
      this.selectedId = this.items[nextIndex]!.id;
      this.statusMessage = '';
    }
  }

  /** Conserva la selección por id cuando los datos cambian. */
  private ensureSelectionVisible(): void {
    const index = this.items.findIndex((item) => item.id === this.selectedId);
    if (index >= 0 && index !== this.selectedIndex) this.selectedIndex = index;
    if (this.selectedIndex < 0 || this.selectedIndex >= this.items.length) this.selectedIndex = 0;
  }

  private footerHints(): string[] {
    if (this.pendingLogout) return ['Enter Confirmar', 'Esc Cancelar', 'Ctrl+C Salir'];
    if (this.showHelp) return ['Esc Cerrar ayuda', '? Alternar', 'Ctrl+C Salir'];
    return ['↑↓ Navegar', '←→ Sección', 'Tab Sección', 'Enter Abrir', '? Ayuda', 'Ctrl+R Actualizar', 'Ctrl+P Comandos', 'Ctrl+C Salir'];
  }

  private sidebarLines(compact: boolean): { lines: string[]; itemLines: number[] } {
    const lines: string[] = [];
    const itemLines: number[] = [];

    const activeStyle = selectionStyle();
    for (const group of GROUPS) {
      const entries = this.items.filter((item) => item.group === group);
      if (entries.length === 0) continue;
      if (!compact && lines.length > 0) lines.push('');
      lines.push(`${COLORS.BOLD}${GROUP_COLOR[group]}${group}${COLORS.RESET}`);
      for (const entry of entries) {
        const index = this.items.indexOf(entry);
        const selected = index === this.selectedIndex;
        itemLines.push(lines.length);
        if (selected) {
          lines.push(`${activeStyle} ${COLORS.ORANGE}❯${COLORS.RESET}${activeStyle} ${entry.label} ${COLORS.RESET}`);
        } else {
          lines.push(`   ${COLORS.TEXT_MUTED}${entry.label}${COLORS.RESET}`);
        }
      }
    }

    return { lines, itemLines };
  }

  private renderSidebar(width: number, height: number): string[] {
    const maxRows = Math.max(1, height - 2);
    let { lines, itemLines } = this.sidebarLines(false);
    if (lines.length > maxRows) {
      // Sin líneas en blanco entre grupos caben todas las opciones.
      ({ lines, itemLines } = this.sidebarLines(true));
    }

    if (lines.length <= maxRows) {
      const out = lines.slice();
      while (out.length < maxRows) out.push('');
      return out;
    }

    const focus = itemLines[this.selectedIndex] ?? 0;
    const start = Math.max(0, Math.min(lines.length - maxRows, focus - Math.floor(maxRows / 2)));
    return lines.slice(start, start + maxRows);
  }

  /** Una sola columna: navegación completa y la descripción de la selección. */
  private renderSmall(width: number, height: number): string[] {
    const maxRows = Math.max(1, height - 2);
    let { lines, itemLines } = this.sidebarLines(true);
    const reserved = Math.min(2, Math.max(0, maxRows - 1));
    const navRows = Math.max(1, maxRows - reserved);

    let nav = lines;
    if (lines.length > navRows) {
      const focus = itemLines[this.selectedIndex] ?? 0;
      const start = Math.max(0, Math.min(lines.length - navRows, focus - Math.floor(navRows / 2)));
      nav = lines.slice(start, start + navRows);
    }

    const item = this.items[this.selectedIndex]!;
    const body = [...nav, '', `${COLORS.TEXT_DIM}${truncate(item.description, Math.max(8, width - 4))}${COLORS.RESET}`];
    return PanelComponent.render({ width, height, title: 'Menú', lines: body });
  }

  private renderMainPanel(width: number, height: number): string[] {
    const item = this.items[this.selectedIndex]!;
    const innerWidth = Math.max(8, width - 4);

    if (this.pendingLogout) {
      return PanelComponent.render({
        width,
        height,
        title: 'Cerrar sesión',
        borderColor: COLORS.WARNING,
        lines: [
          `${COLORS.WARNING}${wrap('Vas a desconectar la cuenta de este dispositivo.', innerWidth)[0]}${COLORS.RESET}`,
          '',
          `${COLORS.TEXT_MUTED}${wrap('La sesión guardada se eliminará. Los manuscritos locales y la caché se conservan.', innerWidth).join(' ')}${COLORS.RESET}`,
          '',
          `${COLORS.BOLD}${COLORS.TEXT_MAIN}¿Confirmar?${COLORS.RESET}`,
          `${COLORS.ORANGE}Enter${COLORS.RESET} ${COLORS.TEXT_MUTED}Confirmar${COLORS.RESET}   ${COLORS.ORANGE}Esc${COLORS.RESET} ${COLORS.TEXT_MUTED}Cancelar${COLORS.RESET}`,
        ],
      });
    }

    const description = wrap(item.description, innerWidth);
    const lines: string[] = [
      `${COLORS.BOLD}${COLORS.TEXT_MAIN}${item.label}${COLORS.RESET}`,
      `${item.badgeColor}${item.badge}${COLORS.RESET}`,
      '',
      ...description.map((part) => `${COLORS.TEXT_MUTED}${part}${COLORS.RESET}`),
      '',
      `${COLORS.BORDER}${'─'.repeat(Math.max(4, Math.min(innerWidth, 48)))}${COLORS.RESET}`,
      '',
      `${COLORS.TEXT_DIM}Contexto${COLORS.RESET}`,
    ];

    if (item.id === 'search' || item.id === 'library') {
      lines.push(`${COLORS.TEXT_MAIN}Cuenta:${COLORS.RESET} ${SessionManager.getUsername() ? `@${SessionManager.getUsername()}` : 'sin autenticar'}`);
      lines.push(`${COLORS.TEXT_MAIN}Biblioteca local:${COLORS.RESET} ${this.stats.stories} manuscritos`);
    } else if (item.id === 'my-stories' || item.id === 'create-story') {
      lines.push(`${COLORS.TEXT_MAIN}Manuscritos:${COLORS.RESET} ${this.stats.stories}`);
      lines.push(`${COLORS.TEXT_MAIN}Capítulos:${COLORS.RESET} ${this.stats.chapters}`);
      if (this.stats.latest) {
        lines.push(`${COLORS.TEXT_MAIN}Reciente:${COLORS.RESET} ${truncate(this.stats.latest.title, Math.max(10, innerWidth - 12))}`);
      }
    } else if (item.id === 'notifications') {
      lines.push(`${COLORS.TEXT_MAIN}Privacidad:${COLORS.RESET} la bandeja no se lee desde la CLI`);
      lines.push(`${COLORS.TEXT_MAIN}Acceso:${COLORS.RESET} se abre la página oficial`);
    } else if (item.id === 'updates') {
      lines.push(`${COLORS.TEXT_MAIN}Canal:${COLORS.RESET} estable · verificación SHA-256`);
      lines.push(`${COLORS.TEXT_MAIN}Origen:${COLORS.RESET} GitHub Releases`);
    } else if (item.id === 'monitoring') {
      lines.push(`${COLORS.TEXT_MAIN}Alcance:${COLORS.RESET} métricas locales observables desde el cliente`);
      lines.push(`${COLORS.TEXT_MAIN}Privacidad:${COLORS.RESET} sin telemetría remota`);
    } else if (item.id === 'profile') {
      const profile = SessionManager.getProfile();
      lines.push(`${COLORS.TEXT_MAIN}Usuario:${COLORS.RESET} ${SessionManager.getUsername() ? `@${SessionManager.getUsername()}` : 'sin autenticar'}`);
      if (profile?.followers !== undefined) lines.push(`${COLORS.TEXT_MAIN}Seguidores:${COLORS.RESET} ${profile.followers}`);
    } else if (item.id === 'settings') {
      lines.push(`${COLORS.TEXT_MAIN}Ubicación:${COLORS.RESET} ~/.wattpad/config`);
      lines.push(`${COLORS.TEXT_MAIN}Alcance:${COLORS.RESET} solo preferencias de Wattpad CLI`);
    } else if (item.id === 'logout') {
      lines.push(`${COLORS.TEXT_MAIN}Sesión:${COLORS.RESET} ${SessionManager.getSession() ? 'guardada y verificable' : 'sin sesión'}`);
      lines.push(`${COLORS.WARNING}Requiere confirmación${COLORS.RESET}`);
    }

    if (this.statusMessage) {
      lines.push('', `${COLORS.INFO}${truncate(this.statusMessage, innerWidth)}${COLORS.RESET}`);
    }

    return PanelComponent.render({ width, height, title: 'Principal', lines });
  }

  private renderPreview(width: number, height: number, terminalWidth: number, terminalHeight: number): string[] {
    const session = SessionManager.getSession();
    const profile = SessionManager.getProfile();
    const status = SessionManager.getStatus();
    const statusText = ({ connected: 'Conectado', offline: 'Sin conexión', expired: 'Sesión expirada', verifying: 'Verificando', unauthenticated: 'Sin autenticar' } as const)[status];
    const innerWidth = Math.max(8, width - 4);

    const lines: string[] = [
      `${COLORS.BOLD}${COLORS.TEXT_MAIN}Cuenta${COLORS.RESET}`,
      `${COLORS.TEXT_MAIN}${session ? `@${session.username}` : 'Sin autenticar'}${COLORS.RESET}`,
      `${COLORS.TEXT_DIM}${statusText}${COLORS.RESET}`,
    ];

    if (profile?.description) {
      lines.push('', `${COLORS.TEXT_MUTED}${wrap(profile.description, innerWidth)[0] ?? ''}${COLORS.RESET}`);
    }

    lines.push('', `${COLORS.BOLD}${COLORS.TEXT_MAIN}Manuscrito reciente${COLORS.RESET}`);
    if (this.stats.latest) {
      const latest = this.stats.latest;
      lines.push(`${COLORS.TEXT_MAIN}${truncate(latest.title, innerWidth)}${COLORS.RESET}`);
      lines.push(`${COLORS.TEXT_DIM}por @${SessionManager.getUsername() || 'autor local'}${COLORS.RESET}`);
      if (latest.description) {
        for (const part of wrap(latest.description, innerWidth).slice(0, 4)) {
          lines.push(`${COLORS.TEXT_MUTED}${part}${COLORS.RESET}`);
        }
      }
    } else {
      lines.push(`${COLORS.TEXT_DIM}Aún no hay manuscritos locales.${COLORS.RESET}`);
      lines.push(`${COLORS.TEXT_DIM}Crea uno desde Crear historia.${COLORS.RESET}`);
    }

    lines.push(
      '',
      `${COLORS.TEXT_DIM}Información${COLORS.RESET}`,
      `${COLORS.TEXT_MUTED}Historias:${COLORS.RESET} ${this.stats.stories}`,
      `${COLORS.TEXT_MUTED}Capítulos:${COLORS.RESET} ${this.stats.chapters}`,
      `${COLORS.TEXT_MUTED}Terminal:${COLORS.RESET} ${terminalWidth}×${terminalHeight}`,
    );

    return PanelComponent.render({ width, height, title: 'Vista previa', lines });
  }

  private renderHelp(width: number, height: number): string[] {
    const innerWidth = Math.max(10, width - 4);
    const rows: Array<[string, string]> = [
      ['↑ ↓', 'Mover la selección'],
      ['← →', 'Cambiar de sección'],
      ['Tab', 'Siguiente sección'],
      ['Enter', 'Abrir la sección seleccionada'],
      ['Esc', 'Volver o cancelar'],
      ['?', 'Mostrar u ocultar esta ayuda'],
      ['Ctrl+R', 'Actualizar datos locales'],
      ['Ctrl+P', 'Paleta de comandos'],
      ['Ctrl+C', 'Salir de forma segura'],
      ['V', 'Vista previa de portada (búsqueda y detalle)'],
      ['O', 'Abrir imagen o historia con el sistema'],
      ['W', 'Abrir la historia en Wattpad'],
    ];
    const lines = rows.map(([key, desc]) => `${COLORS.ORANGE}${key.padEnd(7, ' ')}${COLORS.RESET} ${COLORS.TEXT_MUTED}${truncate(desc, innerWidth - 8)}${COLORS.RESET}`);
    lines.push('', `${COLORS.TEXT_DIM}Las teclas contextuales solo actúan donde tienen sentido.${COLORS.RESET}`);
    const innerRows = Math.max(1, height - 2);
    this.helpScroll.update(lines.length, innerRows);
    const visible = lines.slice(this.helpScroll.offset, this.helpScroll.offset + innerRows);
    return PanelComponent.render({ width, height, title: 'Ayuda', lines: visible });
  }
}

/** Ajuste de texto por palabras al ancho visible disponible. */
function wrap(text: string, width: number): string[] {
  const safeWidth = Math.max(8, width);
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (visibleLength(current) === 0) {
      current = truncate(word, safeWidth);
    } else if (visibleLength(current) + 1 + visibleLength(word) <= safeWidth) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = truncate(word, safeWidth);
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}
