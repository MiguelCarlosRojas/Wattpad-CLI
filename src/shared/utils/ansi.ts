import { COLORS } from '../constants/colors.constants';

/**
 * Utilidades para manejo de cadenas ANSI, cálculo real de ancho en columnas de
 * terminal (soportando caracteres anchos, emojis y pares sustitutos UTF-16) y
 * saneamiento de líneas para renderizado estable.
 */

// Elimina CSI (\x1b[...), OSC (\x1b]...\x07 o \x1b]...\x1b\\),
// DCS/APC/PM/SOS (\x1bP...\x1b\\, \x1b_...\x1b\\) y escapes de 2 bytes.
// eslint-disable-next-line no-control-regex
const ANSI_PATTERN = /\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|[PX^_][\s\S]*?\x1b\\|\[[0-?]*[ -/]*[@-~]|[@-Z\\-_])/g;

/**
 * Elimina secuencias de escape ANSI para calcular longitudes visibles reales.
 */
export function stripAnsi(str: string): string {
  return str.replace(ANSI_PATTERN, '');
}

/**
 * Determina el ancho aproximado en columnas de terminal de un punto de código Unicode.
 */
function codePointWidth(cp: number): number {
  // Caracteres de control y formato invisible (incluye ZWJ, selectores de variación)
  if (cp === 0 || cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) return 0;
  if (cp === 0x200d || cp === 0x200c || cp === 0x200b || cp === 0xfeff) return 0;
  if ((cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef)) return 0;
  // Marcas combinantes
  if (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe20 && cp <= 0xfe2f)
  ) {
    return 0;
  }
  // Emojis de ancho doble comunes y rangos East Asian Wide / Fullwidth
  if (
    cp === 0x231a || cp === 0x231b || cp === 0x2329 || cp === 0x232a ||
    (cp >= 0x23e9 && cp <= 0x23ec) || cp === 0x23f0 || cp === 0x23f3 ||
    cp === 0x25fd || cp === 0x25fe || cp === 0x2614 || cp === 0x2615 ||
    (cp >= 0x2648 && cp <= 0x2653) || cp === 0x267f || cp === 0x2693 ||
    cp === 0x26a1 || cp === 0x26aa || cp === 0x26ab || cp === 0x26bd ||
    cp === 0x26be || cp === 0x26c4 || cp === 0x26c5 || cp === 0x26ce ||
    cp === 0x26d4 || cp === 0x26ea || cp === 0x26f2 || cp === 0x26f3 ||
    cp === 0x26f5 || cp === 0x26fa || cp === 0x26fd || cp === 0x2705 ||
    cp === 0x270a || cp === 0x270b || cp === 0x2728 || cp === 0x274c ||
    cp === 0x274e || (cp >= 0x2753 && cp <= 0x2755) || cp === 0x2757 ||
    (cp >= 0x2795 && cp <= 0x2797) || cp === 0x27b0 || cp === 0x27bf ||
    cp === 0x2b1b || cp === 0x2b1c || cp === 0x2b50 || cp === 0x2b55 ||
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3040 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x1f680 && cp <= 0x1f6ff) ||
    (cp >= 0x1f7e0 && cp <= 0x1f7eb) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x1fa70 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x2fffd) ||
    (cp >= 0x30000 && cp <= 0x3fffd)
  ) {
    return 2;
  }
  return 1;
}

/**
 * Calcula la longitud visible real en columnas de la terminal.
 */
export function visibleLength(str: string): number {
  const plain = stripAnsi(str);
  let width = 0;
  let inZwjSequence = false;
  for (const ch of plain) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    if (cp === 0x200d) {
      inZwjSequence = true;
      continue;
    }
    const w = codePointWidth(cp);
    if (w === 0) continue;
    if (inZwjSequence) {
      inZwjSequence = false;
      continue;
    }
    width += w;
  }
  return width;
}

/**
 * Elimina saltos de línea incrustados y caracteres de control peligrosos para
 * garantizar que una entrada de `lines[]` ocupe exactamente una fila.
 */
export function sanitizeLine(str: string): string {
  // eslint-disable-next-line no-control-regex
  return str.replace(/\r\n|\r|\n/g, ' ').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001A\u001C-\u001F\u007F]/g, '');
}

/**
 * Recorta una cadena a un máximo de columnas visibles conservando las
 * secuencias ANSI existentes y cerrando siempre estilos si hubo recorte.
 */
export function truncateAnsi(str: string, maxColumns: number): string {
  const limit = Math.max(0, Math.floor(maxColumns));
  if (limit === 0) return '';
  if (visibleLength(str) <= limit) return str;

  const target = limit <= 1 ? limit : limit - 1;
  let out = '';
  let used = 0;
  let sawAnsi = false;
  let index = 0;
  const ansiRegex = new RegExp(ANSI_PATTERN.source, 'g');

  while (index < str.length) {
    ansiRegex.lastIndex = index;
    const match = ansiRegex.exec(str);
    if (match && match.index === index) {
      out += match[0];
      sawAnsi = true;
      index = ansiRegex.lastIndex;
      continue;
    }

    const cp = str.codePointAt(index);
    if (cp === undefined) break;
    const char = String.fromCodePoint(cp);
    const w = codePointWidth(cp);
    if (used + w > target) break;
    out += char;
    used += w;
    index += char.length;
  }

  if (limit > 1) out += '…';
  if (sawAnsi) out += COLORS.RESET;
  return out;
}

/**
 * Trunca una cadena con puntos suspensivos respetando caracteres visibles.
 */
export function truncate(str: string, maxLength: number): string {
  const limit = Math.max(0, Math.floor(maxLength));
  if (visibleLength(str) <= limit) return str;
  const raw = stripAnsi(str);
  if (limit <= 0) return '';
  if (limit <= 1) {
    const first = [...raw][0] || '';
    return visibleLength(first) <= limit ? first : '';
  }
  let out = '';
  let used = 0;
  const target = limit - 1;
  for (const ch of raw) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    const w = codePointWidth(cp);
    if (used + w > target) break;
    out += ch;
    used += w;
  }
  return out + '…';
}

/**
 * Divide texto con saltos de línea y lo ajusta por palabras a `maxColumns`
 * columnas visibles. Garantiza cero `\n` en las líneas devueltas.
 */
export function wrapText(text: string, maxColumns: number): string[] {
  const limit = Math.max(8, Math.floor(maxColumns));
  const paragraphs = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const out: string[] = [];

  for (const paragraph of paragraphs) {
    const clean = paragraph.trimEnd();
    if (!clean.trim()) {
      out.push('');
      continue;
    }

    const words = clean.split(/(\s+)/);
    let current = '';
    for (const part of words) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        if (current && visibleLength(current) + 1 <= limit) current += ' ';
        continue;
      }
      const wordLen = visibleLength(part);
      if (wordLen > limit) {
        if (current.trim()) {
          out.push(current.trimEnd());
          current = '';
        }
        let chunk = '';
        let chunkW = 0;
        for (const ch of part) {
          const cp = ch.codePointAt(0) ?? 0;
          const w = codePointWidth(cp);
          if (chunkW + w > limit && chunk) {
            out.push(chunk);
            chunk = '';
            chunkW = 0;
          }
          chunk += ch;
          chunkW += w;
        }
        if (chunk) current = chunk;
        continue;
      }
      if (!current) {
        current = part;
      } else if (visibleLength(current) + wordLen <= limit) {
        current += part;
      } else {
        out.push(current.trimEnd());
        current = part;
      }
    }
    if (current.trim()) out.push(current.trimEnd());
  }

  return out.length > 0 ? out : [''];
}

/**
 * Rellena una cadena a la derecha respetando caracteres ANSI.
 */
export function padRight(str: string, targetLength: number): string {
  const current = visibleLength(str);
  if (current >= targetLength) return str;
  return str + ' '.repeat(targetLength - current);
}

/**
 * Rellena una cadena a la izquierda respetando caracteres ANSI.
 */
export function padLeft(str: string, targetLength: number): string {
  const current = visibleLength(str);
  if (current >= targetLength) return str;
  return ' '.repeat(targetLength - current) + str;
}

/**
 * Centra una cadena dentro de un ancho determinado.
 */
export function padCenter(str: string, targetLength: number): string {
  const current = visibleLength(str);
  if (current >= targetLength) return str;
  const left = Math.floor((targetLength - current) / 2);
  const right = targetLength - current - left;
  return ' '.repeat(left) + str + ' '.repeat(right);
}

/**
 * Crea una línea divisoria continua ajustada a la terminal.
 */
export function divider(width: number = 80, char: string = '─'): string {
  const safeWidth = Math.max(10, Math.floor(width));
  return `${COLORS.BORDER}${char.repeat(safeWidth)}${COLORS.RESET}`;
}
