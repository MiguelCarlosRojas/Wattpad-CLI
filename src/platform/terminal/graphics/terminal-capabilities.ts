import { ImageProtocol } from '../../../shared/types/image.types';

/**
 * Detección de capacidades gráficas de la terminal.
 *
 * La detección es deliberadamente conservadora: solo anuncia un protocolo
 * gráfico cuando el entorno lo identifica de forma fiable. Si no se puede
 * confirmar, se usa el fallback Unicode o se ofrece abrir la imagen con el
 * visor del sistema. Nunca se emiten secuencias gráficas a ciegas.
 */

export interface GraphicsEnvironment {
  TERM?: string;
  TERM_PROGRAM?: string;
  TERM_PROGRAM_VERSION?: string;
  KITTY_WINDOW_ID?: string;
  WT_SESSION?: string;
  WEZTERM_PANE?: string;
  GHOSTTY_RESOURCES_DIR?: string;
  WATTPAD_IMAGE_PROTOCOL?: string;
  [key: string]: string | undefined;
}

export interface TerminalGraphicsInfo {
  protocol: ImageProtocol;
  source: 'override' | 'environment' | 'fallback';
  term: string;
  termProgram: string;
  isWindowsTerminal: boolean;
  /** Bun expone un decodificador de imágenes nativo en esta ejecución. */
  canDecodePixels: boolean;
  supportsInlineImages: boolean;
  canRenderUnicode: boolean;
  reason: string;
}

const VALID_OVERRIDES: Record<string, Exclude<ImageProtocol, 'sixel' | 'kitty' | 'iterm2'> | 'sixel' | 'kitty' | 'iterm2'> = {
  sixel: 'sixel',
  kitty: 'kitty',
  iterm2: 'iterm2',
  unicode: 'unicode',
  none: 'none',
  off: 'none',
};

function parseVersion(value: string | undefined): number[] | null {
  if (!value) return null;
  const match = value.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3] || 0)];
}

function atLeast(version: number[], major: number, minor: number): boolean {
  return version[0]! > major || (version[0] === major && version[1]! >= minor);
}

export function detectTerminalGraphics(
  environment: GraphicsEnvironment = process.env as GraphicsEnvironment,
  options: { isTTY?: boolean; canDecodePixels?: boolean } = {},
): TerminalGraphicsInfo {
  const term = (environment.TERM || '').toLowerCase();
  const termProgram = environment.TERM_PROGRAM || '';
  const termVersion = environment.TERM_PROGRAM_VERSION;
  const isWindowsTerminal = Boolean(environment.WT_SESSION) || /windows_terminal/i.test(termProgram);
  const canDecodePixels = options.canDecodePixels ?? supportsNativeImagePipeline();
  const isTTY = options.isTTY ?? (typeof process !== 'undefined' && process.stdout?.isTTY === true);

  const base = {
    term: environment.TERM || '',
    termProgram,
    isWindowsTerminal,
    canDecodePixels,
  };

  const finalize = (protocol: ImageProtocol, source: TerminalGraphicsInfo['source'], reason: string): TerminalGraphicsInfo => {
    const supportsInlineImages = (protocol === 'sixel' || protocol === 'kitty' || protocol === 'iterm2') && canDecodePixels;
    const effective: ImageProtocol = supportsInlineImages || protocol === 'none'
      ? protocol
      : canDecodePixels ? 'unicode' : 'none';
    return {
      ...base,
      protocol: effective,
      source,
      supportsInlineImages,
      canRenderUnicode: canDecodePixels && isTTY,
      reason: supportsInlineImages && protocol !== effective
        ? `${reason} La decodificación de píxeles no está disponible en este runtime.`
        : reason,
    };
  };

  const override = (environment.WATTPAD_IMAGE_PROTOCOL || '').trim().toLowerCase();
  if (override && override !== 'auto' && override in VALID_OVERRIDES) {
    const protocol = VALID_OVERRIDES[override]!;
    if (protocol === 'unicode') return finalize('unicode', 'override', 'Protocolo forzado por WATTPAD_IMAGE_PROTOCOL=unicode.');
    if (protocol === 'none') return finalize('none', 'override', 'Imágenes desactivadas por WATTPAD_IMAGE_PROTOCOL.');
    if (!canDecodePixels) return finalize(protocol, 'override', 'El protocolo se forzó pero este runtime de Bun no puede decodificar imágenes.');
    return finalize(protocol, 'override', `Protocolo forzado por WATTPAD_IMAGE_PROTOCOL=${override}.`);
  }

  if (!isTTY) {
    return finalize('none', 'fallback', 'La salida no es una terminal interactiva; no se envían secuencias gráficas.');
  }

  if (environment.KITTY_WINDOW_ID || /kitty/.test(term) || environment.GHOSTTY_RESOURCES_DIR || /ghostty/.test(term)) {
    return finalize('kitty', 'environment', 'Terminal Kitty/Ghostty detectada: se usa Kitty Graphics Protocol.');
  }

  if (/iterm/i.test(termProgram) || /wezterm/i.test(termProgram) || environment.WEZTERM_PANE) {
    return finalize('iterm2', 'environment', `${termProgram || 'WezTerm'} detectado: se usan imágenes inline de iTerm2.`);
  }

  if (/sixel/.test(term)) {
    return finalize('sixel', 'environment', `TERM indica soporte SIXEL: ${environment.TERM}.`);
  }

  if (isWindowsTerminal) {
    const version = parseVersion(termVersion);
    if (version && atLeast(version, 1, 22)) {
      return finalize('sixel', 'environment', `Windows Terminal ${termVersion} admite SIXEL.`);
    }
    return finalize(
      'unicode',
      'environment',
      'Windows Terminal detectado, pero la versión no confirma SIXEL (1.22 o posterior). ' +
      'Se usa el fallback Unicode; define WATTPAD_IMAGE_PROTOCOL=sixel si tu versión lo admite.',
    );
  }

  if (termProgram) {
    return finalize('unicode', 'environment', `${termProgram} no anuncia un protocolo gráfico compatible; se usa el fallback Unicode.`);
  }

  return finalize('unicode', 'fallback', 'No se detectó un protocolo gráfico; se usa el fallback Unicode.');
}

/** ¿Este runtime de Bun incluye la canalización nativa Bun.Image? */
export function supportsNativeImagePipeline(): boolean {
  try {
    const runtime = (globalThis as any).Bun;
    return typeof runtime?.Image === 'function';
  } catch {
    return false;
  }
}

let cachedInfo: TerminalGraphicsInfo | null = null;

/** Devuelve la detección memorizada (una vez por proceso). */
export function getTerminalGraphics(): TerminalGraphicsInfo {
  if (!cachedInfo) cachedInfo = detectTerminalGraphics();
  return cachedInfo;
}

/** Solo para pruebas: descarta la detección memorizada. */
export function resetTerminalGraphicsCache(): void {
  cachedInfo = null;
}
