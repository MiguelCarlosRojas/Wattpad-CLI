import fs from 'node:fs';
import readline from 'node:readline/promises';
import { COLORS } from '../../shared/constants/colors.constants';
import { APP_CONSTANTS } from '../../shared/constants/app.constants';
import { ImageDiskCache } from '../../infrastructure/images/image-cache';
import { resolveCellGeometry } from '../../infrastructure/images/image-geometry';
import { LocalStore } from '../../infrastructure/persistence/local-store';
import {
  buildTerminalReport,
  GraphicsProbe,
  ProbeState,
  TerminalReport,
} from './diagnostics/terminal-diagnostics';
import {
  applyTerminalPreferences,
  loadTerminalPreferences,
  resetTerminalPreferences,
  saveTerminalPreferences,
  STORED_PROTOCOLS,
  StoredProtocol,
  terminalConfigPath,
  writeWindowsTerminalFragment,
  removeWindowsTerminalFragment,
} from './terminal-config';

/**
 * Implementación de `wattpad terminal ...`.
 *
 * Cada valor mostrado proviene de una comprobación real (TTY, decodificador,
 * códec, sonda gráfica, AppX de Windows Terminal o caché). No se infiere soporte
 * gráfico del nombre de la shell.
 */

const OK = `${COLORS.SUCCESS}✓${COLORS.RESET}`;
const WARN = `${COLORS.WARNING}◐${COLORS.RESET}`;
const FAIL = `${COLORS.ERROR}×${COLORS.RESET}`;
const INFO = `${COLORS.INFO}·${COLORS.RESET}`;

function line(label: string, value: string, icon = INFO): void {
  console.log(`  ${icon} ${label.padEnd(28, ' ')} ${value}`);
}

function bytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function probeLabel(state: ProbeState): { text: string; icon: string } {
  if (state === 'supported') return { text: 'confirmado por sonda', icon: OK };
  if (state === 'unsupported') return { text: 'la sonda indicó que no', icon: FAIL };
  if (state === 'skipped') return { text: 'omitida', icon: INFO };
  return { text: 'sin respuesta (no se asume)', icon: WARN };
}

function probeDetail(probe: GraphicsProbe): string {
  return probe.detail;
}

/** Recomendación honesta combinando detección, sonda y decodificador. */
export function recommendProtocol(report: TerminalReport): { protocol: StoredProtocol; reason: string } {
  if (!report.isTTY) return { protocol: 'off', reason: 'La salida no es una terminal interactiva.' };
  if (!report.decoder) return { protocol: 'off', reason: 'Este runtime de Bun no puede decodificar imágenes; usa el visor del sistema.' };
  if (report.probe.sixel === 'supported') return { protocol: 'sixel', reason: 'La sonda del terminal confirmó SIXEL (DA1 o XTSMGRAPHICS).' };
  if (report.probe.kitty === 'supported') return { protocol: 'kitty', reason: 'La sonda Kitty confirmó el protocolo gráfico.' };
  if (report.probe.sixel === 'unsupported' && report.graphics.protocol === 'sixel') {
    return { protocol: 'unicode', reason: 'La sonda indicó que SIXEL no está disponible; se evita enviar secuencias a ciegas.' };
  }
  if (report.graphics.protocol === 'sixel') {
    return { protocol: 'sixel', reason: 'Windows Terminal 1.22+ documenta SIXEL; la sonda no respondió, pero el códec local funciona.' };
  }
  if (report.graphics.protocol !== 'none') {
    return { protocol: report.graphics.protocol as StoredProtocol, reason: report.graphics.reason };
  }
  return { protocol: 'unicode', reason: report.graphics.reason };
}

function printHeader(title: string): void {
  console.log(`\n  ${COLORS.BOLD}${COLORS.ORANGE}${APP_CONSTANTS.NAME}${COLORS.RESET} ${COLORS.TEXT_DIM}v${APP_CONSTANTS.VERSION}${COLORS.RESET}  ${COLORS.TEXT_MUTED}${title}${COLORS.RESET}`);
  console.log(`  ${COLORS.BORDER}${'─'.repeat(72)}${COLORS.RESET}`);
}

async function report(options: { probe?: boolean; offline?: boolean } = {}): Promise<TerminalReport> {
  return buildTerminalReport({ probe: options.probe, offline: options.offline });
}

function printReport(report: TerminalReport): void {
  const proberWins = report.probe.sixel === 'supported' && report.decoder;
  const effectiveProtocol = proberWins
    ? 'sixel'
    : report.probe.sixel === 'unsupported' && report.graphics.protocol === 'sixel'
      ? 'unicode'
      : report.graphics.protocol;
  const resolved = proberWins
    ? { protocol: 'SIXEL', icon: OK }
    : effectiveProtocol === 'unicode'
      ? { protocol: report.graphics.canRenderUnicode ? 'Unicode/ANSI' : 'Unicode (sin TTY)', icon: WARN }
      : report.graphics.supportsInlineImages
        ? { protocol: effectiveProtocol.toUpperCase(), icon: OK }
        : { protocol: 'sin imágenes', icon: FAIL };
  const protocolReason = proberWins ? 'La sonda del terminal confirmó SIXEL.' : report.graphics.reason;
  const recommendation = recommendProtocol(report);

  line('Terminal', `${report.terminalName} · ${report.platform}`, INFO);
  line('TTY interactiva', report.isTTY ? `sí · ${report.columns}×${report.rows}` : 'no (salida redirigida)', report.isTTY ? OK : WARN);
  line('UTF-8', report.utf8.value === null ? `no confirmado (${report.utf8.detail})` : `${report.utf8.value ? 'sí' : 'no'} · ${report.utf8.source}`, report.utf8.value ? OK : WARN);
  line('Color de 24 bits', report.truecolor.value === null ? `no declarado (${report.truecolor.source})` : `${report.truecolor.value ? 'sí' : 'no'} · ${report.truecolor.source}`, report.truecolor.value ? OK : WARN);

  if (report.windowsTerminal.detected) {
    const wt = report.windowsTerminal;
    line('Windows Terminal', wt.version ? `instalado ${wt.version} (${wt.source})` : `detectado, versión no legible`, wt.version ? OK : WARN);
  }

  line('Protocolo gráfico', `${resolved.protocol} · ${protocolReason}`, resolved.icon);
  const sixelProbe = probeLabel(report.probe.sixel);
  line('Sonda SIXEL', `${sixelProbe.text} · ${probeDetail(report.probe)}`, sixelProbe.icon);
  if (report.probe.kitty !== 'skipped') {
    const kittyProbe = probeLabel(report.probe.kitty);
    line('Sonda Kitty', kittyProbe.text, kittyProbe.icon);
  }

  line('Decodificador', report.decoder ? 'Bun.Image disponible para JPEG/PNG/WebP' : 'no disponible; solo visor externo', report.decoder ? OK : FAIL);
  const enc = report.encoders;
  line('Códecs locales', `SIXEL ${enc.sixel ? '✓' : '×'} · Kitty ${enc.kitty ? '✓' : '×'} · iTerm2 ${enc.iterm2 ? '✓' : '×'} · Unicode ${enc.unicode ? '✓' : '×'}`, enc.sixel && enc.unicode ? OK : FAIL);
  const geometry = resolveCellGeometry();
  const qualitySetting = LocalStore.loadSettings().imageQuality;
  const qualityLabel = qualitySetting === 'high' ? 'alta' : qualitySetting === 'balanced' ? 'equilibrada' : 'rápida';
  const colorDetail = effectiveProtocol === 'sixel'
    ? 'paleta fija de 240 colores'
    : effectiveProtocol === 'kitty' || effectiveProtocol === 'iterm2'
      ? 'PNG sin pérdida (24/32 bits)'
      : effectiveProtocol === 'unicode'
        ? 'ANSI TrueColor de bloques'
        : 'sin salida gráfica inline (TTY requerida)';
  const resizeAlgo = report.decoder ? 'lanczos3 (Bun.Image)' : 'promedio ponderado por alfa (respaldo)';
  const limitNote = effectiveProtocol === 'unicode'
    ? 'Fallback por bloques; no equivale a imagen nativa por píxeles.'
    : effectiveProtocol === 'sixel'
      ? 'Tamaño físico depende de la fuente del terminal.'
      : 'Sin ampliación artificial por defecto.';
  line('Geometría de celda', `${geometry.width}×${geometry.height} px (${geometry.source === 'override' ? 'declarada' : 'estimada por defecto'})`, INFO);
  line('Algoritmo / calidad', `${resizeAlgo} · ${qualityLabel} · ${colorDetail}`, INFO);
  line('Limitaciones', limitNote, effectiveProtocol === 'unicode' ? WARN : INFO);

  if (report.cache.readable) {
    line('Caché de imágenes', `${report.cache.entries} ${report.cache.entries === 1 ? 'imagen' : 'imágenes'} · ${bytes(report.cache.bytes)}`, OK);
    console.log(`    ${COLORS.TEXT_DIM}${report.cache.root}${COLORS.RESET}`);
  } else {
    line('Caché de imágenes', 'no se pudo leer ~/.wattpad/cache/images', FAIL);
  }

  const stored = loadTerminalPreferences().imageProtocol;
  line('Preferencia guardada', stored === 'auto' ? 'auto (sin forzar)' : stored, INFO);
  line('Recomendación', `${recommendation.protocol} · ${recommendation.reason}`, INFO);
}

async function commandDoctor(args: string[]): Promise<void> {
  const offline = args.includes('--offline');
  const noProbe = args.includes('--no-probe') || !process.stdin.isTTY;
  printHeader('DIAGNÓSTICO DE TERMINAL');
  const data = await report({ probe: !noProbe, offline });
  printReport(data);
  if (process.stdin.isTTY && noProbe) {
    console.log(`\n  ${COLORS.TEXT_DIM}La sonda gráfica activa está desactivada; usa \`wattpad terminal doctor\` en una terminal real para confirmarla.${COLORS.RESET}`);
  }
  console.log(`\n  ${COLORS.TEXT_DIM}Los valores se obtienen de TTY, locale/chcp, AppX, códecs y la sonda del propio emulador.${COLORS.RESET}\n`);
}

async function commandImages(args: string[]): Promise<void> {
  const offline = args.includes('--offline');
  printHeader('IMÁGENES EN EL TERMINAL');
  const data = await report({ probe: false, offline });
  printReport(data);
  console.log('');
  console.log(`  ${COLORS.BOLD}${COLORS.TEXT_MAIN}Usar imágenes${COLORS.RESET}`);
  line('Forzar protocolo', 'WATTPAD_IMAGE_PROTOCOL=auto|sixel|kitty|iterm2|unicode|off', INFO);
  line('Guardar preferencia', 'wattpad terminal setup --protocol=sixel', INFO);
  line('Abrir una portada', 'wattpad  →  Buscar novelas  →  V', INFO);
  line('Si no hay soporte', 'Vistas previas en Unicode o abrir con el visor del sistema', INFO);
  console.log('');
}

function parseProtocol(args: string[]): StoredProtocol | null {
  const raw = args.find((arg) => arg.startsWith('--protocol='))?.slice('--protocol='.length).toLowerCase();
  if (!raw) return null;
  return STORED_PROTOCOLS.includes(raw as StoredProtocol) ? raw as StoredProtocol : null;
}

async function commandSetup(args: string[]): Promise<void> {
  printHeader('CONFIGURACIÓN DE TERMINAL');

  if (args.includes('--remove-wt-fragment')) {
    const result = removeWindowsTerminalFragment();
    line('Fragmento de Windows Terminal', result.message, result.ok ? OK : FAIL);
    if (result.path) console.log(`    ${COLORS.TEXT_DIM}${result.path}${COLORS.RESET}`);
    console.log('');
    return;
  }

  let protocol = parseProtocol(args);
  const wantsFragment = args.includes('--write-wt-fragment');

  if (!protocol && !wantsFragment) {
    if (!process.stdin.isTTY) {
      console.log(`  ${COLORS.WARNING}Modo no interactivo.${COLORS.RESET} Usa:\n`);
      console.log(`    wattpad terminal setup --protocol=auto|sixel|kitty|iterm2|unicode|off`);
      console.log(`    wattpad terminal setup --write-wt-fragment\n`);
      return;
    }
    const data = await report({ probe: true });
    const recommendation = recommendProtocol(data);
    printReport(data);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      console.log(`\n  ${COLORS.BOLD}Protocolo${COLORS.RESET} ${COLORS.TEXT_DIM}(auto, sixel, kitty, iterm2, unicode, off)${COLORS.RESET}`);
      const answer = (await rl.question(`  Elige [${recommendation.protocol}]: `)).trim().toLowerCase();
      const chosen = answer === '' ? recommendation.protocol : answer;
      if (!STORED_PROTOCOLS.includes(chosen as StoredProtocol)) throw new Error(`Protocolo inválido: ${chosen}`);
      protocol = chosen as StoredProtocol;
      const fragment = (await rl.question('  ¿Añadir también un perfil reversible a Windows Terminal? (s/N): ')).trim().toLowerCase();
      if (/^(s|si|sí|y|yes)$/.test(fragment)) {
        const result = writeWindowsTerminalFragment();
        line('Fragmento de Windows Terminal', result.message, result.ok ? OK : FAIL);
      }
    } catch (error) {
      console.log(`  ${COLORS.ERROR}${error instanceof Error ? error.message : 'Configuración cancelada.'}${COLORS.RESET}`);
      return;
    } finally {
      rl.close();
    }
  }

  if (protocol) {
    saveTerminalPreferences({ imageProtocol: protocol, updatedAt: new Date().toISOString() });
    if (protocol !== 'auto') process.env.WATTPAD_IMAGE_PROTOCOL = protocol === 'off' ? 'off' : protocol;
    line('Preferencia guardada', `${protocol} en ${terminalConfigPath()}`, OK);
  }

  if (wantsFragment) {
    const result = writeWindowsTerminalFragment();
    line('Fragmento de Windows Terminal', result.message, result.ok ? OK : FAIL);
    if (result.path) console.log(`    ${COLORS.TEXT_DIM}${result.path}${COLORS.RESET}`);
  }

  console.log(`\n  ${COLORS.TEXT_DIM}No se modificó settings.json ni se eliminaron perfiles. El fragmento se puede quitar con --remove-wt-fragment.${COLORS.RESET}\n`);
}

async function commandReset(args: string[]): Promise<void> {
  printHeader('RESTABLECER CONFIGURACIÓN DE TERMINAL');
  const clearCache = args.includes('--cache');
  const confirmed = args.includes('--yes');

  if (!confirmed) {
    if (!process.stdin.isTTY) {
      console.log(`  ${COLORS.WARNING}Se requiere confirmación.${COLORS.RESET} Vuelve a ejecutar con --yes.\n`);
      return;
    }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = (await rl.question(`  Se borrará solo la configuración de terminal de Wattpad CLI${clearCache ? ' y la caché de imágenes' : ''}. ¿Continuar? (s/N): `)).trim().toLowerCase();
      if (!/^(s|si|sí|y|yes)$/.test(answer)) {
        console.log('  Cancelado. No se modificó nada.\n');
        return;
      }
    } finally {
      rl.close();
    }
  }

  const result = resetTerminalPreferences();
  line('Configuración de terminal', result.removed ? 'eliminada' : 'no existía', OK);
  console.log(`    ${COLORS.TEXT_DIM}${result.path}${COLORS.RESET}`);

  if (clearCache) {
    try {
      const cache = new ImageDiskCache();
      fs.rmSync(cache.getRoot(), { recursive: true, force: true });
      line('Caché de imágenes', 'eliminada', OK);
    } catch {
      line('Caché de imágenes', 'no se pudo eliminar por completo', WARN);
    }
  }

  console.log(`\n  ${COLORS.TEXT_DIM}La sesión, los manuscritos y la configuración personal de Windows Terminal no se tocaron.${COLORS.RESET}\n`);
}

function printUsage(): void {
  console.log(`\n  ${COLORS.BOLD}${COLORS.ORANGE}wattpad terminal${COLORS.RESET} ${COLORS.TEXT_DIM}— terminal y gráficos${COLORS.RESET}\n`);
  console.log(`  ${COLORS.TEXT_MAIN}wattpad terminal doctor${COLORS.RESET}                Diagnóstico real de TTY, UTF-8, color, protocolo y códecs`);
  console.log(`  ${COLORS.TEXT_MAIN}wattpad terminal images${COLORS.RESET}                Estado de las imágenes y recomendaciones`);
  console.log(`  ${COLORS.TEXT_MAIN}wattpad terminal setup${COLORS.RESET}                 Elegir protocolo y guardar la preferencia`);
  console.log(`  ${COLORS.TEXT_MAIN}wattpad terminal setup --protocol=sixel${COLORS.RESET}  Guardar sin preguntas`);
  console.log(`  ${COLORS.TEXT_MAIN}wattpad terminal setup --write-wt-fragment${COLORS.RESET}  Perfil reversible en Windows Terminal`);
  console.log(`  ${COLORS.TEXT_MAIN}wattpad terminal setup --remove-wt-fragment${COLORS.RESET} Quitar el perfil de Wattpad CLI`);
  console.log(`  ${COLORS.TEXT_MAIN}wattpad terminal reset${COLORS.RESET}                 Borrar solo la configuración de terminal de Wattpad`);
  console.log(`  ${COLORS.TEXT_MAIN}wattpad terminal reset --cache --yes${COLORS.RESET}   Borrar también la caché de imágenes\n`);
  console.log(`  ${COLORS.TEXT_DIM}Variables: WATTPAD_IMAGE_PROTOCOL=auto|sixel|kitty|iterm2|unicode|off${COLORS.RESET}`);
  console.log(`  ${COLORS.TEXT_DIM}Nunca se modifica la configuración personal de Windows Terminal sin autorización.${COLORS.RESET}\n`);
}

export async function runTerminalCommand(args: string[]): Promise<void> {
  // La preferencia guardada se aplica antes de cualquier detección.
  applyTerminalPreferences();
  const sub = (args[0] || '').toLowerCase();
  if (sub === 'doctor') return commandDoctor(args.slice(1));
  if (sub === 'images') return commandImages(args.slice(1));
  if (sub === 'setup') return commandSetup(args.slice(1));
  if (sub === 'reset') return commandReset(args.slice(1));
  printUsage();
}
