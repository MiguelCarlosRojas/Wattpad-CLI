import { SearchFilters, LANGUAGE_OPTIONS, languageIdFor } from '../../../shared/types/search.types';
import { COLORS, selectionStyle } from '../../../shared/constants/colors.constants';
import { KeyPressEvent } from '../../../shared/types/navigation.types';
import { selectionWindow } from '../../../platform/terminal/layout/viewport';
import { truncate, truncateAnsi } from '../../../shared/utils/ansi';

export interface DraftFilters {
  langIdx: number;
  statusIdx: number;
  genreIdx: number;
  sortIdx: number;
  mature: boolean;
  tags: string[];
  minReadsIdx: number;
  minVotesIdx: number;
  minChaptersIdx: number;
  datePresetIdx: number;
  customDate: string;
}

export type FilterPanelAction = 'none' | 'apply' | 'clear' | 'cancel';

const STATUSES = ['Todos', 'En curso', 'Completada'];
const GENRES = ['Todos', 'Romance', 'Fantasía', 'Ciencia ficción', 'Misterio', 'Terror', 'Aventura', 'Drama', 'Acción', 'Juvenil'];
const SORTS = ['Relevancia', 'Popularidad', 'Recientes'];
const MIN_READS = [0, 100, 1000, 10000, 50000];
const MIN_VOTES = [0, 10, 100, 1000, 5000];
const MIN_CHAPTERS = [0, 1, 5, 10, 20];
const DATE_PRESETS = ['Cualquiera', 'Últimos 7 días', 'Últimos 30 días', 'Últimos 90 días', 'Último año', 'Fecha personalizada'];
const DATE_DAYS = [0, 7, 30, 90, 365, 0];

function defaultDraft(): DraftFilters {
  return {
    langIdx: 0, statusIdx: 0, genreIdx: 0, sortIdx: 0, mature: false, tags: [],
    minReadsIdx: 0, minVotesIdx: 0, minChaptersIdx: 0, datePresetIdx: 0, customDate: '',
  };
}

function cloneDraft(draft: DraftFilters): DraftFilters {
  return { ...draft, tags: [...draft.tags] };
}

function isValidDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`));
}

function formatThreshold(value: number): string {
  return value === 0 ? 'Sin mínimo' : value.toLocaleString('es-ES');
}

export class SearchFiltersPanel {
  public static readonly GENRES = GENRES;
  public static readonly STATUSES = STATUSES;
  public static readonly SORTS = SORTS;

  private applied: DraftFilters = defaultDraft();
  private draft: DraftFilters = defaultDraft();
  private selectedRow = 0; // 0..9 filtros, 10 Aplicar, 11 Limpiar, 12 Cancelar
  private editMode: 'none' | 'tag' | 'date' = 'none';
  private editBuffer = '';
  private feedback = '';

  private static readonly ROW_COUNT = 13;

  public open(): void {
    this.draft = cloneDraft(this.applied);
    this.selectedRow = 0;
    this.editMode = 'none';
    this.editBuffer = '';
    this.feedback = '';
  }

  public isEditing(): boolean {
    return this.editMode !== 'none';
  }

  public getFilters(query: string): SearchFilters {
    const d = this.applied;
    const language = LANGUAGE_OPTIONS[d.langIdx]?.code ?? 'all';
    let updatedAfter: string | undefined;
    if (d.datePresetIdx === 5) {
      if (isValidDate(d.customDate)) updatedAfter = d.customDate;
    } else if (d.datePresetIdx > 0) {
      const days = DATE_DAYS[d.datePresetIdx] || 0;
      if (days > 0) updatedAfter = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    }
    return {
      query,
      genre: GENRES[d.genreIdx] ?? 'Todos',
      status: d.statusIdx === 1 ? 'ongoing' : d.statusIdx === 2 ? 'completed' : 'all',
      language: language === 'all' ? 'all' : language,
      sort: d.sortIdx === 1 ? 'popular' : d.sortIdx === 2 ? 'recent' : 'relevance',
      mature: d.mature,
      tags: [...d.tags],
      minReads: MIN_READS[d.minReadsIdx] ?? 0,
      minVotes: MIN_VOTES[d.minVotesIdx] ?? 0,
      minChapters: MIN_CHAPTERS[d.minChaptersIdx] ?? 0,
      updatedAfter,
    };
  }

  /** Lista legible de filtros activos, indicando cuáles son de servidor y cuáles locales. */
  public describeActive(): string[] {
    const f = this.getFilters('');
    const parts: string[] = [];
    const lang = LANGUAGE_OPTIONS[this.applied.langIdx];
    if (lang && lang.id > 0 && languageIdFor(f.language)) parts.push(`Idioma [servidor]: ${lang.label}`);
    if (f.genre !== 'Todos') parts.push(`Género [local]: ${f.genre}`);
    if (f.status !== 'all') parts.push(`Estado [local]: ${f.status === 'completed' ? 'Completada' : 'En curso'}`);
    if (f.sort !== 'relevance') parts.push(`Orden [local]: ${SORTS[this.applied.sortIdx]}`);
    if (f.mature) parts.push('Adultos [cliente]: Sí');
    if (f.tags && f.tags.length > 0) parts.push(`Etiquetas [local]: ${f.tags.join(', ')}`);
    if (f.minReads) parts.push(`Lecturas mín. [local]: ${f.minReads}`);
    if (f.minVotes) parts.push(`Votos mín. [local]: ${f.minVotes}`);
    if (f.minChapters) parts.push(`Capítulos mín. [local]: ${f.minChapters}`);
    if (f.updatedAfter) parts.push(`Actualizado desde [local]: ${f.updatedAfter}`);
    return parts;
  }

  public getDraftMetrics(): { resultCount?: number } {
    return {};
  }

  public render(width: number, maxRows: number): string[] {
    if (maxRows <= 0) return [];
    const d = this.draft;
    const activeStyle = selectionStyle();
    const maxWidth = Math.max(20, width - 6);
    const rowLabel = (idx: number, label: string, value: string, hint = ''): string => {
      const selected = idx === this.selectedRow;
      const cursor = selected ? `${COLORS.ORANGE}❯${COLORS.RESET} ` : '  ';
      const labelColor = selected ? `${COLORS.BOLD}${COLORS.TEXT_MAIN}` : COLORS.TEXT_MUTED;
      const valColor = selected ? `${COLORS.ORANGE}${value}${COLORS.RESET}` : `${COLORS.TEXT_MAIN}${value}${COLORS.RESET}`;
      if (selected) {
        return `  ${cursor}${activeStyle}${truncate(`${label.padEnd(30)}: ${value}${hint ? `  ${hint}` : ''}`, maxWidth)} ${COLORS.RESET}`;
      }
      return `  ${cursor}${labelColor}${truncate(label.padEnd(30), 30)}${COLORS.RESET}: ${valColor}`;
    };

    const lang = LANGUAGE_OPTIONS[d.langIdx] ?? LANGUAGE_OPTIONS[0]!;
    const tagsValue = d.tags.length > 0 ? d.tags.join(', ') : 'Ninguna';
    const dateLabel = DATE_PRESETS[d.datePresetIdx] ?? 'Cualquiera';
    const customSuffix = d.datePresetIdx === 5 ? (d.customDate ? ` (${d.customDate})` : ' (sin fecha)') : '';

    const rows: string[] = [
      rowLabel(0, 'Idioma [servidor]', `◄ ${lang.label} ►`),
      rowLabel(1, 'Estado [local, página]', `◄ ${STATUSES[d.statusIdx]} ►`),
      rowLabel(2, 'Género [local, página]', `◄ ${GENRES[d.genreIdx]} ►`),
      rowLabel(3, 'Orden [local, página]', `◄ ${SORTS[d.sortIdx]} ►`),
      rowLabel(4, 'Contenido adulto', d.mature ? 'Sí' : 'No'),
      rowLabel(5, 'Etiquetas [local, página]', truncate(tagsValue, Math.max(12, maxWidth - 40)), d.tags.length ? 'X quita' : 'Enter añade'),
      rowLabel(6, 'Lecturas mínimas [local]', `◄ ${formatThreshold(MIN_READS[d.minReadsIdx] ?? 0)} ►`),
      rowLabel(7, 'Votos mínimos [local]', `◄ ${formatThreshold(MIN_VOTES[d.minVotesIdx] ?? 0)} ►`),
      rowLabel(8, 'Capítulos mínimos [local]', `◄ ${formatThreshold(MIN_CHAPTERS[d.minChaptersIdx] ?? 0)} ►`),
      rowLabel(9, 'Actualizado desde [local]', `◄ ${dateLabel}${customSuffix} ►`),
    ];

    const actionLabel = (idx: number, text: string, color: string): string => {
      const selected = idx === this.selectedRow;
      if (selected) return `  ${activeStyle} ${COLORS.ORANGE}❯${COLORS.RESET}${activeStyle} ${text} ${COLORS.RESET}`;
      return `    ${color}${text}${COLORS.RESET}`;
    };
    rows.push(actionLabel(10, 'Aplicar filtros y buscar', COLORS.SUCCESS));
    rows.push(actionLabel(11, 'Limpiar borrador', COLORS.WARNING));
    rows.push(actionLabel(12, 'Cancelar (conserva filtros aplicados)', COLORS.TEXT_MUTED));

    const header = `  ${COLORS.BOLD}${COLORS.ORANGE}Filtros de búsqueda${COLORS.RESET} ${COLORS.TEXT_DIM}· servidor confirmado vs. filtros locales de la página actual${COLORS.RESET}`;
    const controls = this.editMode === 'tag'
      ? `  ${COLORS.INFO}Etiqueta:${COLORS.RESET} ${this.editBuffer}_  ${COLORS.TEXT_DIM}Enter añade · Esc cancela${COLORS.RESET}`
      : this.editMode === 'date'
        ? `  ${COLORS.INFO}Fecha (AAAA-MM-DD):${COLORS.RESET} ${this.editBuffer}_  ${COLORS.TEXT_DIM}Enter guarda · Esc cancela${COLORS.RESET}`
        : this.feedback
          ? `  ${COLORS.WARNING}${truncate(this.feedback, maxWidth)}${COLORS.RESET}`
          : `  ${COLORS.TEXT_DIM}Enter aplica · C limpia · Esc cancela · los cambios no buscan hasta aplicar${COLORS.RESET}`;

    if (maxRows === 1) return [truncateAnsi(header, width)];
    const reserve = 2; // controls + blank
    const availableRows = Math.max(1, maxRows - reserve);
    const win = selectionWindow(rows.length, this.selectedRow, availableRows);
    const visible = rows.slice(win.start, win.end);
    const out = [header, ...visible, controls];
    return out.slice(0, maxRows).map((line) => truncateAnsi(line, width));
  }

  /**
   * Procesa una tecla. Solo devuelve acciones 'apply'/'clear'/'cancel'; los
   * cambios de selectores nunca disparan búsquedas por sí solos.
   */
  public handleKey(event: KeyPressEvent): { handled: boolean; action: FilterPanelAction } {
    const key = event.key;
    if (this.editMode !== 'none') {
      if (key === 'escape') {
        this.editMode = 'none';
        this.editBuffer = '';
        return { handled: true, action: 'none' };
      }
      if (key === 'enter') {
        if (this.editMode === 'tag') {
          const tag = this.editBuffer.trim();
          if (tag) {
            if (this.draft.tags.length >= 8) this.feedback = 'Máximo 8 etiquetas locales.';
            else if (!this.draft.tags.some((existing) => existing.toLowerCase() === tag.toLowerCase())) this.draft.tags.push(tag);
            else this.feedback = 'La etiqueta ya está en la lista.';
          }
        } else {
          const value = this.editBuffer.trim();
          if (isValidDate(value)) {
            this.draft.customDate = value;
            this.draft.datePresetIdx = 5;
            this.feedback = '';
          } else {
            this.feedback = 'Usa una fecha válida con formato AAAA-MM-DD.';
          }
        }
        this.editMode = 'none';
        this.editBuffer = '';
        return { handled: true, action: 'none' };
      }
      if (key === 'backspace') {
        this.editBuffer = this.editBuffer.slice(0, -1);
        return { handled: true, action: 'none' };
      }
      if (key.length === 1 && !event.ctrl && !event.alt) {
        this.editBuffer += key;
        return { handled: true, action: 'none' };
      }
      return { handled: true, action: 'none' };
    }

    if (key === 'escape') return { handled: true, action: 'cancel' };
    if (key === 'up' || key === 'wheel-up') {
      const delta = key === 'wheel-up' ? -3 : -1;
      this.selectedRow = (this.selectedRow + delta + SearchFiltersPanel.ROW_COUNT) % SearchFiltersPanel.ROW_COUNT;
      return { handled: true, action: 'none' };
    }
    if (key === 'down' || key === 'wheel-down') {
      const delta = key === 'wheel-down' ? 3 : 1;
      this.selectedRow = (this.selectedRow + delta) % SearchFiltersPanel.ROW_COUNT;
      return { handled: true, action: 'none' };
    }
    if (key === 'pageup') {
      this.selectedRow = 0;
      return { handled: true, action: 'none' };
    }
    if (key === 'pagedown') {
      this.selectedRow = SearchFiltersPanel.ROW_COUNT - 1;
      return { handled: true, action: 'none' };
    }
    if (key === 'home') {
      this.selectedRow = 0;
      return { handled: true, action: 'none' };
    }
    if (key === 'end') {
      this.selectedRow = SearchFiltersPanel.ROW_COUNT - 1;
      return { handled: true, action: 'none' };
    }
    if ((key === 'c' || key === 'C') && !event.ctrl) {
      this.clearDraft();
      return { handled: true, action: 'clear' };
    }
    if (key === 'enter') {
      if (this.selectedRow === 10) return { handled: true, action: 'apply' };
      if (this.selectedRow === 11) {
        this.clearDraft();
        return { handled: true, action: 'clear' };
      }
      if (this.selectedRow === 12) return { handled: true, action: 'cancel' };
      if (this.selectedRow === 5) {
        this.editMode = 'tag';
        this.editBuffer = '';
        return { handled: true, action: 'none' };
      }
      if (this.selectedRow === 9) {
        if (this.draft.datePresetIdx === 5) {
          this.editMode = 'date';
          this.editBuffer = this.draft.customDate;
        } else {
          return { handled: true, action: 'apply' };
        }
        return { handled: true, action: 'none' };
      }
      if (this.selectedRow === 4) {
        this.draft.mature = !this.draft.mature;
        return { handled: true, action: 'none' };
      }
      return { handled: true, action: 'apply' };
    }
    if ((key === 'x' || key === 'X') && !event.ctrl && this.selectedRow === 5) {
      if (this.draft.tags.length > 0) this.draft.tags.pop();
      return { handled: true, action: 'none' };
    }
    if (key === 'left' || key === 'right') {
      const dir = key === 'right' ? 1 : -1;
      const cycle = (value: number, length: number): number => (value + dir + length) % length;
      switch (this.selectedRow) {
        case 0: this.draft.langIdx = cycle(this.draft.langIdx, LANGUAGE_OPTIONS.length); break;
        case 1: this.draft.statusIdx = cycle(this.draft.statusIdx, STATUSES.length); break;
        case 2: this.draft.genreIdx = cycle(this.draft.genreIdx, GENRES.length); break;
        case 3: this.draft.sortIdx = cycle(this.draft.sortIdx, SORTS.length); break;
        case 4: this.draft.mature = !this.draft.mature; break;
        case 6: this.draft.minReadsIdx = cycle(this.draft.minReadsIdx, MIN_READS.length); break;
        case 7: this.draft.minVotesIdx = cycle(this.draft.minVotesIdx, MIN_VOTES.length); break;
        case 8: this.draft.minChaptersIdx = cycle(this.draft.minChaptersIdx, MIN_CHAPTERS.length); break;
        case 9: this.draft.datePresetIdx = cycle(this.draft.datePresetIdx, DATE_PRESETS.length); break;
        default: break;
      }
      return { handled: true, action: 'none' };
    }
    return { handled: false, action: 'none' };
  }

  public apply(): void {
    this.applied = cloneDraft(this.draft);
    this.editMode = 'none';
    this.editBuffer = '';
    this.feedback = '';
  }

  public clearDraft(): void {
    this.draft = defaultDraft();
    this.editMode = 'none';
    this.editBuffer = '';
    this.feedback = 'Borrador limpio. Pulsa Aplicar para buscar sin filtros.';
  }

  public cancel(): void {
    this.draft = cloneDraft(this.applied);
    this.editMode = 'none';
    this.editBuffer = '';
    this.feedback = '';
  }
}
