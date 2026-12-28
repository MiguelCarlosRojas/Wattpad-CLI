/**
 * Tipos de datos para búsqueda y filtros de novelas
 */

export interface SearchFilters {
  query: string;
  genre: string;      // 'Todos' o género específico (filtro local en la página)
  status: string;     // 'all' | 'ongoing' | 'completed' (filtro local en la página)
  language: string;   // 'all' o código de idioma (es, en, fr, ...) o id numérico confirmado
  sort: string;       // 'relevance' | 'popular' | 'recent' (orden local de la página)
  mature: boolean;
  /** Etiquetas libres: se aplican localmente sobre la página recibida. */
  tags?: string[];
  /** Umbrales opcionales: solo se aplican si la página contiene datos suficientes. */
  minReads?: number;
  minVotes?: number;
  minChapters?: number;
  /** Fecha ISO YYYY-MM-DD: filtra la página por última actualización. */
  updatedAfter?: string;
}

export interface SearchResultItem {
  id: string;
  title: string;
  authorUsername: string;
  authorName: string;
  /** Avatar real del autor cuando Wattpad lo incluye en la respuesta. */
  authorAvatarUrl?: string;
  description: string;
  coverUrl?: string;
  genre: string;
  status: 'ongoing' | 'completed';
  statusLabel: string;
  chaptersCount: number;
  reads: number;
  votes: number;
  tags: string[];
  language?: string;
  lastUpdated: string;
  wattpadUrl: string;
}

export interface LanguageOption {
  code: string;
  id: number;
  label: string;
}

/**
 * Identificadores numéricos verificados en vivo contra el parámetro `language`
 * de la API de búsqueda de Wattpad. Solo se envía el id numérico al servidor;
 * etiquetas como "es" no funcionan como filtro del servidor.
 */
export const LANGUAGE_OPTIONS: LanguageOption[] = [
  { code: 'all', id: 0, label: 'Todos' },
  { code: 'en', id: 1, label: 'Inglés' },
  { code: 'fr', id: 2, label: 'Francés' },
  { code: 'it', id: 3, label: 'Italiano' },
  { code: 'de', id: 4, label: 'Alemán' },
  { code: 'es', id: 5, label: 'Español' },
  { code: 'pt', id: 6, label: 'Portugués' },
  { code: 'ru', id: 7, label: 'Ruso' },
  { code: 'zh-TW', id: 8, label: 'Chino tradicional' },
  { code: 'ja', id: 9, label: 'Japonés' },
  { code: 'ko', id: 10, label: 'Coreano' },
  { code: 'other', id: 11, label: 'Otro' },
  { code: 'zh-CN', id: 12, label: 'Chino simplificado' },
  { code: 'nl', id: 13, label: 'Neerlandés' },
  { code: 'pl', id: 14, label: 'Polaco' },
  { code: 'ro', id: 15, label: 'Rumano' },
  { code: 'ar', id: 16, label: 'Árabe' },
  { code: 'he', id: 17, label: 'Hebreo' },
  { code: 'fil', id: 18, label: 'Filipino' },
  { code: 'vi', id: 19, label: 'Vietnamita' },
  { code: 'id', id: 20, label: 'Indonesio' },
  { code: 'hi', id: 21, label: 'Hindi' },
  { code: 'ms', id: 22, label: 'Malayo' },
  { code: 'tr', id: 23, label: 'Turco' },
  { code: 'cs', id: 24, label: 'Checo' },
  { code: 'ml', id: 25, label: 'Malayalam' },
];

export function languageIdFor(language: string | number | undefined): number | null {
  if (language === undefined || language === null || language === '' || language === 'all') return null;
  if (typeof language === 'number') return Number.isInteger(language) && language > 0 ? language : null;
  const trimmed = String(language).trim().toLowerCase();
  if (!trimmed || trimmed === 'all') return null;
  if (/^\d+$/.test(trimmed)) {
    const id = Number(trimmed);
    return id > 0 ? id : null;
  }
  return LANGUAGE_OPTIONS.find((option) => option.code.toLowerCase() === trimmed)?.id ?? null;
}

/** Etiquetas que indican explícitamente el alcance de cada filtro en la interfaz. */
export type FilterScope = 'servidor' | 'local (página actual)';
