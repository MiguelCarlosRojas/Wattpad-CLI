import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS, selectionStyle } from '../../../shared/constants/colors.constants';
import { LocalStore, CliSettings, getDefaultSettings, ImageProtocolSetting, ImageQualitySetting, MetricsLogLevelSetting } from '../../../infrastructure/persistence/local-store';
import { applyRuntimeSettings } from '../../../infrastructure/persistence/settings-runtime';
import { dataStateLine } from '../../../shared/constants/data-state.constants';
import { FileManager } from '../../../infrastructure/filesystem/file-manager';
import { ImageDiskCache } from '../../../infrastructure/images/image-cache';
import { metrics } from '../../../infrastructure/observability/metrics-service';
import { composeViewFrame, resolveViewport, ScrollState } from '../../../platform/terminal/layout/viewport';
import { truncate } from '../../../shared/utils/ansi';
import { isDeveloperBuild } from '../../../shared/config/build-flavor';

type GroupName = 'General' | 'Terminal' | 'Imágenes' | 'Actualizaciones' | 'Monitorización' | 'Datos';

type FieldKey =
  | 'theme'
  | 'autoSaveEnabled'
  | 'autoSaveIntervalSeconds'
  | 'defaultLanguage'
  | 'imageProtocol'
  | 'imageQuality'
  | 'imageCacheTtlDays'
  | 'autoUpdates'
  | 'updateChannel'
  | 'updateCheckIntervalHours'
  | 'metricsEnabled'
  | 'metricsLogLevel'
  | 'metricsRetentionDays'
  | 'documentsDir'
  | 'action-export-diagnostic'
  | 'action-reset'
  | 'action-clear-cache';

interface SettingRow {
  key: FieldKey;
  group: GroupName;
  label: string;
  hint: string;
}

function buildRows(): SettingRow[] {
  const dev = isDeveloperBuild();
  return [
    { key: 'theme', group: 'General', label: 'Tema de preferencia', hint: '←→ cambia' },
    { key: 'autoSaveEnabled', group: 'General', label: 'Autoguardado del editor', hint: '←→ activa/desactiva' },
    { key: 'autoSaveIntervalSeconds', group: 'General', label: 'Intervalo de autoguardado', hint: '←→ ±5 s' },
    { key: 'defaultLanguage', group: 'General', label: 'Idioma predeterminado', hint: '←→ cambia' },

    { key: 'imageProtocol', group: 'Terminal', label: 'Protocolo de imágenes', hint: '←→ cambia' },

    { key: 'imageQuality', group: 'Imágenes', label: 'Calidad de renderizado', hint: '←→ cambia' },
    { key: 'imageCacheTtlDays', group: 'Imágenes', label: 'Vigencia de caché (días)', hint: '←→ ±1 día' },

    { key: 'autoUpdates', group: 'Actualizaciones', label: 'Comprobar actualizaciones automáticamente', hint: '←→ activa/desactiva' },
    { key: 'updateChannel', group: 'Actualizaciones', label: 'Canal de actualizaciones', hint: '←→ cambia' },
    { key: 'updateCheckIntervalHours', group: 'Actualizaciones', label: 'Intervalo de comprobación (horas)', hint: '←→ ±1 h' },

    ...(dev ? [
      { key: 'metricsEnabled' as const, group: 'Monitorización' as const, label: 'Registrar métricas de desarrollo', hint: '←→ activa/desactiva' },
      { key: 'metricsLogLevel' as const, group: 'Monitorización' as const, label: 'Nivel mínimo de errores', hint: '←→ cambia' },
      { key: 'metricsRetentionDays' as const, group: 'Monitorización' as const, label: 'Retención de métricas (días)', hint: '←→ ±1 día' },
    ] : []),

    { key: 'documentsDir', group: 'Datos', label: 'Directorio de documentos', hint: 'D o Enter edita' },
    ...(dev ? [{ key: 'action-export-diagnostic' as const, group: 'Datos' as const, label: 'Exportar diagnóstico', hint: 'Enter guarda JSON' }] : []),
    { key: 'action-reset', group: 'Datos', label: 'Restablecer preferencias', hint: 'Enter confirmar' },
    { key: 'action-clear-cache', group: 'Datos', label: 'Vaciar caché de imágenes', hint: 'Enter confirmar' },
  ];
}

const PROTOCOLS: ImageProtocolSetting[] = ['auto', 'sixel', 'kitty', 'iterm2', 'unicode', 'none'];
const QUALITIES: ImageQualitySetting[] = ['high', 'balanced', 'fast'];
const LEVELS: MetricsLogLevelSetting[] = ['DEBUG', 'INFO', 'WARNING', 'ERROR', 'FATAL'];
const LANGUAGES = ['es', 'en', 'pt'];

export class SettingsView implements ViewInterface {
  public id = 'settings' as const;
  private settings: CliSettings;
  private selectedIndex = 0;
  private editPath = false;
  private pathDraft = '';
  private message = 'Preferencias almacenadas en el equipo. No se envía nada a Wattpad.';
  private dirty = false;
  private pendingConfirm: 'reset' | 'clear-cache' | null = null;
  private scroll = new ScrollState();

  private readonly rows: SettingRow[];

  constructor(private onBack: () => void) {
    this.settings = LocalStore.loadSettings();
    this.rows = buildRows();
  }

  private save(): void {
    LocalStore.saveSettings(this.settings);
    applyRuntimeSettings(this.settings);
    this.dirty = false;
    this.message = 'Configuración local guardada y aplicada.';
  }

  private valueFor(key: FieldKey): string {
    switch (key) {
      case 'theme': return this.settings.theme === 'dark' ? 'Oscuro' : 'Zen';
      case 'autoSaveEnabled': return this.settings.autoSaveEnabled ? 'Activado' : 'Desactivado';
      case 'autoSaveIntervalSeconds': return `${this.settings.autoSaveIntervalSeconds} segundos`;
      case 'defaultLanguage': return this.settings.defaultLanguage;
      case 'imageProtocol': return this.settings.imageProtocol === 'auto' ? 'Automático (terminal)' : this.settings.imageProtocol.toUpperCase();
      case 'imageQuality': return this.settings.imageQuality === 'high' ? 'Alta' : this.settings.imageQuality === 'balanced' ? 'Equilibrada' : 'Rápida';
      case 'imageCacheTtlDays': return `${this.settings.imageCacheTtlDays} días`;
      case 'autoUpdates': return this.settings.autoUpdates ? 'Activado' : 'Desactivado';
      case 'updateChannel': return this.settings.updateChannel === 'stable' ? 'Estable' : 'Beta';
      case 'updateCheckIntervalHours': return `${this.settings.updateCheckIntervalHours} horas`;
      case 'metricsEnabled': return this.settings.metricsEnabled ? 'Activado' : 'Desactivado';
      case 'metricsLogLevel': return this.settings.metricsLogLevel;
      case 'metricsRetentionDays': return `${this.settings.metricsRetentionDays} días`;
      case 'documentsDir': return this.settings.documentsDir;
      case 'action-export-diagnostic': return 'Genera un JSON sanitizado sin tokens ni cookies';
      case 'action-reset': return 'Volver a valores por defecto (pide confirmación)';
      case 'action-clear-cache': return 'Elimina archivos de caché de imágenes (pide confirmación)';
    }
  }

  private adjust(key: FieldKey, direction: -1 | 1): void {
    switch (key) {
      case 'theme':
        this.settings.theme = this.settings.theme === 'dark' ? 'zen' : 'dark';
        break;
      case 'autoSaveEnabled':
        this.settings.autoSaveEnabled = !this.settings.autoSaveEnabled;
        break;
      case 'autoSaveIntervalSeconds':
        this.settings.autoSaveIntervalSeconds = Math.min(300, Math.max(5, this.settings.autoSaveIntervalSeconds + direction * 5));
        break;
      case 'defaultLanguage': {
        const idx = LANGUAGES.indexOf(this.settings.defaultLanguage);
        this.settings.defaultLanguage = LANGUAGES[(idx + direction + LANGUAGES.length) % LANGUAGES.length]!;
        break;
      }
      case 'imageProtocol': {
        const idx = PROTOCOLS.indexOf(this.settings.imageProtocol);
        this.settings.imageProtocol = PROTOCOLS[(idx + direction + PROTOCOLS.length) % PROTOCOLS.length]!;
        break;
      }
      case 'imageQuality': {
        const idx = QUALITIES.indexOf(this.settings.imageQuality);
        this.settings.imageQuality = QUALITIES[(idx + direction + QUALITIES.length) % QUALITIES.length]!;
        break;
      }
      case 'imageCacheTtlDays':
        this.settings.imageCacheTtlDays = Math.min(90, Math.max(1, this.settings.imageCacheTtlDays + direction));
        break;
      case 'autoUpdates':
        this.settings.autoUpdates = !this.settings.autoUpdates;
        break;
      case 'updateChannel':
        this.settings.updateChannel = this.settings.updateChannel === 'stable' ? 'beta' : 'stable';
        break;
      case 'updateCheckIntervalHours':
        this.settings.updateCheckIntervalHours = Math.min(168, Math.max(1, this.settings.updateCheckIntervalHours + direction));
        break;
      case 'metricsEnabled':
        this.settings.metricsEnabled = !this.settings.metricsEnabled;
        break;
      case 'metricsLogLevel': {
        const idx = LEVELS.indexOf(this.settings.metricsLogLevel);
        this.settings.metricsLogLevel = LEVELS[(idx + direction + LEVELS.length) % LEVELS.length]!;
        break;
      }
      case 'metricsRetentionDays':
        this.settings.metricsRetentionDays = Math.min(365, Math.max(1, this.settings.metricsRetentionDays + direction));
        break;
      default:
        return;
    }
    this.dirty = true;
    this.message = 'Cambios pendientes. Pulsa S para guardar y aplicar.';
  }

  private activateRow(): void {
    const row = this.rows[this.selectedIndex];
    if (!row) return;
    if (row.key === 'documentsDir') {
      this.pathDraft = this.settings.documentsDir;
      this.editPath = true;
      return;
    }
    if (row.key === 'action-export-diagnostic' && isDeveloperBuild()) {
      try {
        const exported = metrics.exportDiagnosticToFile('json');
        this.message = `Diagnóstico sanitizado guardado en ${exported}`;
      } catch (error) {
        this.message = error instanceof Error ? `No se pudo exportar: ${error.message}` : 'No se pudo exportar el diagnóstico.';
      }
      return;
    }
    if (row.key === 'action-reset') {
      this.pendingConfirm = 'reset';
      return;
    }
    if (row.key === 'action-clear-cache') {
      this.pendingConfirm = 'clear-cache';
      return;
    }
    if (row.key === 'autoSaveEnabled' || row.key === 'autoUpdates' || row.key === 'metricsEnabled') {
      this.adjust(row.key, 1);
    } else if (row.key === 'theme' || row.key === 'updateChannel') {
      this.adjust(row.key, 1);
    } else if (row.key === 'imageProtocol' || row.key === 'imageQuality' || row.key === 'metricsLogLevel' || row.key === 'defaultLanguage') {
      this.adjust(row.key, 1);
    }
  }

  public render(width: number, height: number): string[] {
    const viewport = resolveViewport(width, height);
    const header = HeaderComponent.render({ width, connectedUser: SessionManager.getUsername(), height });
    const footer = FooterComponent.render(this.editPath
      ? ['Escribir ruta', 'Enter Guardar', 'Esc Cancelar']
      : this.pendingConfirm
        ? ['Enter Confirmar', 'Esc Cancelar']
        : ['↑↓ Navegar', '←→ Cambiar', 'Enter Activar', 'S Guardar', 'Esc Volver'],
      width, height);

    const top: string[] = [
      ...header,
      `  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Configuración local${COLORS.RESET}`,
      `  ${truncate(dataStateLine('local', this.message), Math.max(16, width - 4))}`,
    ];

    const activeStyle = selectionStyle();
    const content: string[] = [];
    const rowLine: number[] = [];
    let currentGroup: GroupName | null = null;

    this.rows.forEach((row, index) => {
      if (row.group !== currentGroup) {
        currentGroup = row.group;
        if (content.length > 0) content.push('');
        content.push(`  ${COLORS.BOLD}${COLORS.INFO}${row.group}${COLORS.RESET}`);
      }
      rowLine[index] = content.length;
      const selected = index === this.selectedIndex;
      const value = this.valueFor(row.key);
      const isAction = row.key.startsWith('action-');
      const valueColor = isAction ? COLORS.WARNING : COLORS.TEXT_MAIN;
      if (selected) {
        const line = `  ${activeStyle} ${COLORS.ORANGE}❯${COLORS.RESET}${activeStyle} ${row.label}: ${truncate(value, Math.max(8, width - 34))} ${COLORS.RESET}  ${COLORS.TEXT_DIM}(${row.hint})${COLORS.RESET}`;
        content.push(line);
      } else {
        content.push(`     ${COLORS.TEXT_MUTED}${row.label}:${COLORS.RESET} ${valueColor}${truncate(value, Math.max(8, width - 30))}${COLORS.RESET}  ${COLORS.TEXT_DIM}(${row.hint})${COLORS.RESET}`);
      }
    });

    content.push('');
    if (this.editPath) {
      content.push(`  ${COLORS.ORANGE}Ruta de documentos:${COLORS.RESET} ${this.pathDraft}_`);
      content.push(`  ${COLORS.TEXT_DIM}Enter guarda la ruta; Esc cancela. Debe ser una ruta local.${COLORS.RESET}`);
    } else if (this.pendingConfirm === 'reset') {
      content.push(`  ${COLORS.WARNING}${COLORS.BOLD}¿Restablecer todas las preferencias a sus valores por defecto?${COLORS.RESET}`);
      content.push(`  ${COLORS.TEXT_MUTED}${isDeveloperBuild() ? 'No se eliminan sesión, manuscritos, caché ni métricas.' : 'No se eliminan sesión, manuscritos ni caché.'} Enter confirma · Esc cancela.${COLORS.RESET}`);
    } else if (this.pendingConfirm === 'clear-cache') {
      content.push(`  ${COLORS.WARNING}${COLORS.BOLD}¿Vaciar la caché de imágenes en disco?${COLORS.RESET}`);
      content.push(`  ${COLORS.TEXT_MUTED}Se eliminarán solo imágenes descargadas; no toca sesión, manifiestos ni manuscritos. Enter confirma · Esc cancela.${COLORS.RESET}`);
    } else {
      content.push(`  ${COLORS.TEXT_DIM}Directorio de datos: ${truncate(FileManager.getRoot(), Math.max(12, width - 28))}${COLORS.RESET}`);
      content.push(`  ${COLORS.TEXT_DIM}Tema, autoguardado y protocolo se aplican al guardar.${COLORS.RESET}`);
      if (this.dirty) content.push(`  ${COLORS.WARNING}Hay cambios sin guardar. Presiona S para guardarlos y aplicarlos.${COLORS.RESET}`);
    }

    const bodyRows = Math.max(1, viewport.frameRows - top.length - footer.length);
    this.scroll.update(content.length, bodyRows);
    const selectedLine = rowLine[this.selectedIndex] ?? 0;
    if (selectedLine < this.scroll.offset) this.scroll.scrollTo(selectedLine);
    else if (selectedLine >= this.scroll.offset + bodyRows) this.scroll.scrollTo(selectedLine - bodyRows + 1);

    const body = content.slice(this.scroll.offset, this.scroll.offset + bodyRows);
    return composeViewFrame({ width, height, header: top, body, footer, fill: true });
  }

  public handleKey(event: KeyPressEvent): void {
    if (this.pendingConfirm) {
      if (event.key === 'enter') {
        if (this.pendingConfirm === 'reset') {
          this.settings = getDefaultSettings();
          LocalStore.saveSettings(this.settings);
          applyRuntimeSettings(this.settings);
          this.dirty = false;
          this.message = 'Preferencias restablecidas a los valores por defecto.';
        } else {
          const removed = new ImageDiskCache().clear();
          metrics.setCacheSizeBytes(0);
          this.message = `Caché de imágenes vaciada (${removed.removedEntries} entradas eliminadas).`;
        }
        this.pendingConfirm = null;
      } else if (event.key === 'escape') {
        this.pendingConfirm = null;
        this.message = 'Operación cancelada.';
      }
      return;
    }

    if (this.editPath) {
      if (event.key === 'escape') {
        this.editPath = false;
        this.message = 'Edición de ruta cancelada.';
      } else if (event.key === 'enter') {
        const value = this.pathDraft.trim();
        if (value) {
          this.settings.documentsDir = value;
          this.dirty = true;
          this.message = 'Ruta cambiada. Pulsa S para guardar y aplicar.';
        }
        this.editPath = false;
      } else if (event.key === 'backspace') {
        this.pathDraft = this.pathDraft.slice(0, -1);
      } else if (event.key.length === 1 && !event.ctrl && !event.alt) {
        this.pathDraft += event.key;
      }
      return;
    }

    if (event.key === 'escape') {
      if (this.dirty) this.save();
      this.onBack();
      return;
    }

    if (event.key === 'up' || event.key === 'wheel-up') {
      const delta = event.key === 'wheel-up' ? -3 : -1;
      this.selectedIndex = (this.selectedIndex + delta + this.rows.length) % this.rows.length;
      return;
    }
    if (event.key === 'down' || event.key === 'wheel-down') {
      const delta = event.key === 'wheel-down' ? 3 : 1;
      this.selectedIndex = (this.selectedIndex + delta) % this.rows.length;
      return;
    }
    if (event.key === 'pageup') {
      this.selectedIndex = Math.max(0, this.selectedIndex - 5);
      return;
    }
    if (event.key === 'pagedown') {
      this.selectedIndex = Math.min(this.rows.length - 1, this.selectedIndex + 5);
      return;
    }
    if (event.key === 'home') {
      this.selectedIndex = 0;
      return;
    }
    if (event.key === 'end') {
      this.selectedIndex = this.rows.length - 1;
      return;
    }
    if (event.key.toLowerCase() === 's' && !event.ctrl) {
      this.save();
      return;
    }
    if (event.key.toLowerCase() === 'd' && !event.ctrl) {
      if (this.rows[this.selectedIndex]?.key === 'documentsDir') {
        this.pathDraft = this.settings.documentsDir;
        this.editPath = true;
      }
      return;
    }
    if (event.key === 'enter' || event.key === ' ') {
      this.activateRow();
      return;
    }
    if (event.key === 'left' || event.key === 'right') {
      const row = this.rows[this.selectedIndex];
      if (row && !row.key.startsWith('action-') && row.key !== 'documentsDir') {
        this.adjust(row.key, event.key === 'right' ? 1 : -1);
      }
    }
  }
}
