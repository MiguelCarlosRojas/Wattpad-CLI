import { ViewInterface, KeyPressEvent } from '../../../shared/types/navigation.types';
import { HeaderComponent } from '../../../platform/terminal/components/header';
import { FooterComponent } from '../../../platform/terminal/components/footer';
import { SessionManager } from '../../../auth/session/session-manager';
import { COLORS, selectionStyle } from '../../../shared/constants/colors.constants';
import { LocalStore, CliSettings } from '../../../infrastructure/persistence/local-store';
import { dataStateLine } from '../../../shared/constants/data-state.constants';
import { FileManager } from '../../../infrastructure/filesystem/file-manager';
import { fitLines } from '../../../platform/terminal/layout/terminal-layout';

export class SettingsView implements ViewInterface {
  public id = 'settings' as const;
  private settings: CliSettings;
  private selectedIndex = 0;
  private editPath = false;
  private pathDraft = '';
  private message = 'Preferencias almacenadas en el equipo. No se envía nada a Wattpad.';
  private dirty = false;

  private readonly fields = ['theme', 'autosave', 'language', 'documents'] as const;
  private readonly languages = ['es', 'en', 'pt'];

  constructor(private onBack: () => void) {
    this.settings = LocalStore.loadSettings();
  }

  private save(): void {
    LocalStore.saveSettings(this.settings);
    this.dirty = false;
    this.message = 'Configuración local guardada.';
  }

  public render(width: number, height: number): string[] {
    const lines = HeaderComponent.render({ width, connectedUser: SessionManager.getUsername() });
    lines.push(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Configuración local${COLORS.RESET}`);
    lines.push('');
    lines.push(dataStateLine('local', this.message));
    lines.push('');
    lines.push(`  ${COLORS.TEXT_DIM}Directorio de datos: ${FileManager.getRoot()}${COLORS.RESET}`);
    lines.push('');

    const rows: Array<[string, string]> = [
      ['Tema de preferencia', this.settings.theme === 'dark' ? 'Oscuro' : 'Zen'],
      ['Autoguardado', `${this.settings.autoSaveIntervalSeconds} segundos`],
      ['Idioma predeterminado', this.settings.defaultLanguage],
      ['Directorio de documentos', this.settings.documentsDir],
    ];

    const activeStyle = selectionStyle();
    rows.forEach(([label, value], index) => {
      const selected = index === this.selectedIndex;
      const editable = index === 0 || index === 1 || index === 2 ? `${COLORS.TEXT_DIM}(← → cambia)${COLORS.RESET}` : `${COLORS.TEXT_DIM}(D editar)${COLORS.RESET}`;
      if (selected) {
        lines.push(`  ${activeStyle} ${COLORS.ORANGE}❯${COLORS.RESET}${activeStyle} ${label}: ${value} ${COLORS.RESET}  ${editable}`);
      } else {
        lines.push(`     ${COLORS.TEXT_MUTED}${label}:${COLORS.RESET} ${COLORS.TEXT_MAIN}${value}${COLORS.RESET}  ${editable}`);
      }
      lines.push('');
    });

    if (this.editPath) {
      lines.push(`  ${COLORS.ORANGE}Ruta de documentos:${COLORS.RESET} ${this.pathDraft}_`);
      lines.push(`  ${COLORS.TEXT_DIM}Enter guarda la ruta; Esc cancela. Debe ser una ruta local.${COLORS.RESET}`);
    } else {
      lines.push(`  ${COLORS.TEXT_DIM}El editor usa el intervalo de autoguardado configurado. El tema es una preferencia guardada.${COLORS.RESET}`);
      if (this.dirty) lines.push(`  ${COLORS.WARNING}Hay cambios sin guardar. Presiona S para guardarlos.${COLORS.RESET}`);
    }

    const footer = FooterComponent.render(this.editPath
      ? ['Escribir ruta', 'Enter Guardar', 'Esc Cancelar']
      : ['↑↓ Navegar', '←→ Cambiar', 'D Editar ruta', 'S Guardar', 'Esc Volver'], width);
    return fitLines([...fitLines(lines, Math.max(5, height - 1 - footer.length)), ...footer], Math.max(8, height - 1));
  }

  public handleKey(event: KeyPressEvent): void {
    if (this.editPath) {
      if (event.key === 'escape') {
        this.editPath = false;
      } else if (event.key === 'enter') {
        const value = this.pathDraft.trim();
        if (value) {
          this.settings.documentsDir = value;
          this.dirty = true;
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
      this.selectedIndex = (this.selectedIndex - 1 + this.fields.length) % this.fields.length;
      return;
    }
    if (event.key === 'down' || event.key === 'wheel-down') {
      this.selectedIndex = (this.selectedIndex + 1) % this.fields.length;
      return;
    }
    if (event.key.toLowerCase() === 's' && !event.ctrl) {
      this.save();
      return;
    }
    if (event.key.toLowerCase() === 'd' && !event.ctrl) {
      if (this.fields[this.selectedIndex] === 'documents') {
        this.pathDraft = this.settings.documentsDir;
        this.editPath = true;
      }
      return;
    }

    if (event.key === 'left' || event.key === 'right') {
      const field = this.fields[this.selectedIndex];
      if (field === 'theme') {
        this.settings.theme = this.settings.theme === 'dark' ? 'zen' : 'dark';
        this.dirty = true;
      } else if (field === 'autosave') {
        const delta = event.key === 'right' ? 5 : -5;
        this.settings.autoSaveIntervalSeconds = Math.min(300, Math.max(5, this.settings.autoSaveIntervalSeconds + delta));
        this.dirty = true;
      } else if (field === 'language') {
        const current = this.languages.indexOf(this.settings.defaultLanguage);
        const next = (current + (event.key === 'right' ? 1 : -1) + this.languages.length) % this.languages.length;
        this.settings.defaultLanguage = this.languages[next];
        this.dirty = true;
      }
    }
  }
}
