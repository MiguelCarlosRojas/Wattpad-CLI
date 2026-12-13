import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { detectTerminalGraphics, getTerminalGraphics, resetTerminalGraphicsCache, TerminalGraphicsInfo } from '../graphics/terminal-capabilities';
import { encodeKitty, encodeSixel, encodeIterm2, renderUnicodeBlock } from '../../../infrastructure/images/image-encoders';
import { decodePng, encodePng } from '../../../infrastructure/images/png-codec';
import { ImageDiskCache } from '../../../infrastructure/images/image-cache';

const execFileAsync = promisify(execFile);

/**
 * Diagnóstico del terminal basado en comprobaciones reales.
 *
 * Nada se deduce solo del nombre de la shell: se consulta el sistema operativo,
 * se comprueba el TTY, se ejecuta la canalización de imágenes de extremo a
 * extremo y, cuando el terminal lo permite, se lanza una sonda gráfica activa.
 */

export type ProbeState = 'supported' | 'unsupported' | 'no-response' | 'skipped';

export interface GraphicsProbe {
  sixel: ProbeState;
  kitty: ProbeState;
  /** Respuesta primaria de atributos del terminal, si llegó. */
  deviceAttributes: string | null;
  detail: string;
}

export interface TerminalReport {
  terminalName: string;
  platform: string;
  isTTY: boolean;
  columns: number;
  rows: number;
  utf8: { value: boolean | null; source: string; detail: string };
  truecolor: { value: boolean | null; source: string };
  graphics: TerminalGraphicsInfo;
  decoder: boolean;
  encoders: { sixel: boolean; kitty: boolean; iterm2: boolean; unicode: boolean };
  windowsTerminal: { detected: boolean; installed: boolean | null; version: string | null; source: string };
  probe: GraphicsProbe;
  cache: { entries: number; bytes: number; root: string; readable: boolean };
}

export interface TerminalReportOptions {
  env?: NodeJS.ProcessEnv;
  isTTY?: boolean;
  /** Ejecuta la sonda activa (solo tiene sentido en un TTY real). */
  probe?: boolean;
  /** Omite consultas al sistema operativo; útil en pruebas. */
  offline?: boolean;
  probeTimeoutMs?: number;
}

function envValue(env: NodeJS.ProcessEnv, key: string): string {
  return (env[key] || '').trim();
}

/** Nombre legible del terminal, a partir de variables que sí publica cada emulador. */
export function detectTerminalName(env: NodeJS.ProcessEnv = process.env): string {
  const termProgram = envValue(env, 'TERM_PROGRAM');
  if (envValue(env, 'WT_SESSION') || /windows.?terminal/i.test(termProgram)) return 'Windows Terminal';
  if (envValue(env, 'KITTY_WINDOW_ID') || /kitty/i.test(termProgram)) return 'Kitty';
  if (envValue(env, 'WEZTERM_PANE') || /wezterm/i.test(termProgram)) return 'WezTerm';
  if (envValue(env, 'GHOSTTY_RESOURCES_DIR') || /ghostty/i.test(termProgram)) return 'Ghostty';
  if (/vscode/i.test(termProgram) || envValue(env, 'VSCODE_PID')) return 'Visual Studio Code';
  if (/iterm/i.test(termProgram)) return 'iTerm2';
  if (/tmux/i.test(envValue(env, 'TERM'))) return 'tmux';
  if (process.platform === 'win32') return envValue(env, 'ComSpec') ? 'Consola de Windows' : 'Terminal de Windows';
  return termProgram || envValue(env, 'TERM') || 'Terminal desconocido';
}

async function runCommand(command: string, args: string[], timeoutMs = 4000): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(command, args, {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    });
    return String(stdout).trim() || null;
  } catch {
    return null;
  }
}

/** Consulta la versión instalada real de Windows Terminal (AppX), no `wt --version`. */
export async function queryWindowsTerminalVersion(): Promise<string | null> {
  if (process.platform !== 'win32') return null;
  const script = '(Get-AppxPackage Microsoft.WindowsTerminal -ErrorAction SilentlyContinue).Version';
  const output = await runCommand('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], 6000);
  if (!output) return null;
  const match = output.match(/(\d+\.\d+\.\d+\.\d+)/);
  return match ? match[1]! : null;
}

/** Código de página activo en Windows: 65001 significa UTF-8. */
async function queryWindowsCodePage(): Promise<string | null> {
  const output = await runCommand('chcp.com', [], 3000);
  if (!output) return null;
  const match = output.match(/(\d{3,5})/);
  return match ? match[1]! : null;
}

function detectUtf8Sync(env: NodeJS.ProcessEnv): { value: boolean | null; source: string; detail: string } {
  const lang = `${envValue(env, 'LC_ALL')} ${envValue(env, 'LC_CTYPE')} ${envValue(env, 'LANG')}`.toLowerCase();
  if (/utf-?8/.test(lang)) {
    return { value: true, source: 'locale', detail: 'La configuración regional declara UTF-8.' };
  }
  if (process.platform === 'win32' && envValue(env, 'WT_SESSION')) {
    return { value: true, source: 'Windows Terminal', detail: 'Windows Terminal usa UTF-8 internamente.' };
  }
  return { value: null, source: 'locale', detail: 'La configuración regional no declara UTF-8.' };
}

export async function detectUtf8(
  env: NodeJS.ProcessEnv = process.env,
  offline = false,
): Promise<{ value: boolean | null; source: string; detail: string }> {
  const base = detectUtf8Sync(env);
  if (base.value !== null || offline) return base;
  if (process.platform === 'win32') {
    const codePage = await queryWindowsCodePage();
    if (codePage) {
      return {
        value: codePage === '65001',
        source: `chcp ${codePage}`,
        detail: codePage === '65001' ? 'La consola usa la página de códigos UTF-8.' : `La consola usa la página de códigos ${codePage}, no UTF-8.`,
      };
    }
  }
  return base;
}

/** ¿El entorno declara color de 24 bits? Se informa la fuente, nunca se inventa. */
export function detectTruecolor(env: NodeJS.ProcessEnv = process.env): { value: boolean | null; source: string } {
  const colorterm = envValue(env, 'COLORTERM').toLowerCase();
  if (colorterm === 'truecolor' || colorterm === '24bit') {
    return { value: true, source: 'COLORTERM' };
  }
  if (envValue(env, 'WT_SESSION') || envValue(env, 'KITTY_WINDOW_ID') || envValue(env, 'WEZTERM_PANE')) {
    return { value: true, source: 'identidad del terminal' };
  }
  if (/256color/.test(envValue(env, 'TERM'))) return { value: false, source: 'TERM (256 colores)' };
  return { value: null, source: 'sin declaración' };
}

/**
 * Comprueba de verdad la canalización local: genera un PNG, lo decodifica y lo
 * codifica en cada protocolo. Detecta roturas del códec sin tocar la red.
 */
export function runImagePipelineSelfTest(): TerminalReport['encoders'] {
  try {
    const pixels = new Uint8Array(4 * 4 * 4);
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = 255;
      pixels[i + 1] = 97;
      pixels[i + 2] = 34;
      pixels[i + 3] = 255;
    }
    const png = encodePng({ width: 4, height: 4, data: pixels });
    const decoded = decodePng(png);
    const sixel = encodeSixel(decoded);
    const kitty = encodeKitty(png, 2, 2);
    const iterm2 = encodeIterm2(png, 2, 2);
    const unicode = renderUnicodeBlock(decoded, 2, 1);
    return {
      sixel: sixel.startsWith('\x1bP') && sixel.endsWith('\x1b\\') && sixel.length > 20,
      kitty: kitty.includes('\x1b_G') && kitty.includes('\x1b\\'),
      iterm2: iterm2.includes('\x1b]1337;File=') && iterm2.endsWith('\x07'),
      unicode: unicode.length === 1 && unicode[0]!.includes('▀'),
    };
  } catch {
    return { sixel: false, kitty: false, iterm2: false, unicode: false };
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Interpreta la respuesta acumulada de la sonda gráfica. */
export function parseGraphicsProbeResponse(collected: string): GraphicsProbe {
  const da1Match = collected.match(/\x1b\[[?>]?([0-9;]*)c/);
  const deviceAttributes = da1Match ? da1Match[1] || '' : null;
  const da1Params = deviceAttributes ? deviceAttributes.split(';') : [];
  const sixelMatch = collected.match(/\x1b\[\?1;(\d+);(\d+)S/);
  const sixelFromDa1 = da1Params.includes('4');
  const sixel: ProbeState = sixelMatch
    ? (sixelMatch[1] === '0' && Number(sixelMatch[2]) > 0 ? 'supported' : 'unsupported')
    : sixelFromDa1
      ? 'supported'
      : 'no-response';
  const kitty: ProbeState = collected.includes('OK') ? 'supported' : 'no-response';

  const detail = sixelMatch
    ? `XTSMGRAPHICS respondió status=${sixelMatch[1]}, registros=${sixelMatch[2]}.`
    : sixelFromDa1
      ? 'DA1 confirmó SIXEL con el parámetro 4.'
      : kitty === 'supported'
        ? 'Kitty confirmó la consulta gráfica.'
        : 'El terminal no respondió con soporte gráfico; no se asume.';

  return { sixel, kitty, deviceAttributes, detail };
}

/**
 * Sonda gráfica activa. Envía las consultas estándar y escucha la respuesta del
 * emulador. Si no hay respuesta, se informa `no-response`: no se asume soporte.
 */
export async function probeTerminalGraphics(
  options: { isTTY?: boolean; timeoutMs?: number } = {},
): Promise<GraphicsProbe> {
  const isTTY = options.isTTY ?? process.stdin.isTTY === true;
  if (!isTTY) {
    return { sixel: 'skipped', kitty: 'skipped', deviceAttributes: null, detail: 'La entrada no es una terminal interactiva; sonda omitida.' };
  }
  if (process.env.WATTPAD_TERMINAL_PROBE === '0') {
    return { sixel: 'skipped', kitty: 'skipped', deviceAttributes: null, detail: 'Sonda desactivada por WATTPAD_TERMINAL_PROBE=0.' };
  }

  const stdin = process.stdin;
  let previousRaw: boolean | undefined;
  let collected = '';
  const onData = (chunk: Buffer | string): void => {
    collected += chunk.toString('utf8');
  };

  try {
    previousRaw = (stdin as unknown as { isRaw?: boolean }).isRaw;
    stdin.setRawMode?.(true);
    stdin.resume();
    stdin.on('data', onData);
    // XTSMGRAPHICS (registros de color SIXEL), DA1 y consulta Kitty.
    process.stdout.write('\x1b[?1;1;0S\x1b[c\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\');
    await wait(Math.max(100, Math.min(1500, options.timeoutMs ?? 350)));
  } catch {
    return { sixel: 'no-response', kitty: 'no-response', deviceAttributes: null, detail: 'No se pudo iniciar la sonda gráfica.' };
  } finally {
    stdin.removeListener('data', onData);
    try {
      stdin.setRawMode?.(previousRaw === true);
      if (previousRaw !== true) stdin.pause();
    } catch {
      /* la entrada ya no está disponible */
    }
  }

  return parseGraphicsProbeResponse(collected);
}

export async function buildTerminalReport(options: TerminalReportOptions = {}): Promise<TerminalReport> {
  const env = options.env || process.env;
  const isTTY = options.isTTY ?? process.stdout.isTTY === true;
  const graphics = getTerminalGraphics();
  const decoder = graphics.canDecodePixels;
  const encoders = runImagePipelineSelfTest();
  const detected = Boolean(envValue(env, 'WT_SESSION')) || /windows.?terminal/i.test(envValue(env, 'TERM_PROGRAM'));

  let wtVersion: string | null = null;
  if (detected && !options.offline) {
    wtVersion = await queryWindowsTerminalVersion();
  }

  const probe = options.probe
    ? await probeTerminalGraphics({ isTTY: process.stdin.isTTY === true, timeoutMs: options.probeTimeoutMs })
    : { sixel: 'skipped' as ProbeState, kitty: 'skipped' as ProbeState, deviceAttributes: null, detail: 'Sonda no solicitada.' };

  let cache: TerminalReport['cache'] = { entries: 0, bytes: 0, root: new ImageDiskCache().getRoot(), readable: false };
  try {
    const stats = new ImageDiskCache().stats();
    cache = { ...stats, readable: true };
  } catch {
    /* caché ilegible: se informa como no disponible */
  }

  return {
    terminalName: detectTerminalName(env),
    platform: `${process.platform} ${process.arch}`,
    isTTY,
    columns: process.stdout.columns || 0,
    rows: process.stdout.rows || 0,
    utf8: await detectUtf8(env, options.offline),
    truecolor: detectTruecolor(env),
    graphics,
    decoder,
    encoders,
    windowsTerminal: {
      detected,
      installed: detected && !options.offline ? wtVersion !== null : null,
      version: wtVersion,
      source: detected ? (wtVersion ? 'Get-AppxPackage Microsoft.WindowsTerminal' : 'no se pudo leer la versión instalada') : 'no aplica',
    },
    probe,
    cache,
  };
}

/** Lee el archivo de configuración de terminal de Wattpad CLI. */
export function readTerminalPreferences(filePath: string): Record<string, unknown> | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/**
 * Sonda real al arrancar la TUI. Solo actúa cuando la detección por entorno no
 * pudo confirmar un protocolo y el terminal es Windows Terminal. Si DA1 o
 * XTSMGRAPHICS confirman SIXEL se activa; si lo niegan, se usa Unicode.
 * Un silencio del emulador no se interpreta como soporte.
 */
export async function applyRuntimeGraphicsProbe(environment: NodeJS.ProcessEnv = process.env): Promise<'sixel' | 'unicode' | 'unchanged'> {
  if (environment.WATTPAD_IMAGE_PROTOCOL && environment.WATTPAD_IMAGE_PROTOCOL.trim().toLowerCase() !== 'auto') {
    return 'unchanged';
  }
  if (!process.stdout.isTTY || !process.stdin.isTTY) return 'unchanged';
  const base = detectTerminalGraphics(environment, { isTTY: true });
  if (!base.isWindowsTerminal || base.protocol !== 'unicode') return 'unchanged';

  const probe = await probeTerminalGraphics({ isTTY: true, timeoutMs: 450 });
  if (probe.sixel === 'supported') {
    environment.WATTPAD_IMAGE_PROTOCOL = 'sixel';
    resetTerminalGraphicsCache();
    return 'sixel';
  }
  if (probe.sixel === 'unsupported') {
    environment.WATTPAD_IMAGE_PROTOCOL = 'unicode';
    resetTerminalGraphicsCache();
    return 'unicode';
  }
  return 'unchanged';
}
