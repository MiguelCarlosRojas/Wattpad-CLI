import { RgbaImage } from '../../shared/types/image.types';

/**
 * Codificadores de imágenes para terminales.
 *
 * - SIXEL: Windows Terminal 1.22+, xterm, foot, mlterm y otros.
 * - Kitty Graphics Protocol: kitty, Ghostty y WezTerm.
 * - iTerm2 inline images: iTerm2, WezTerm y compatibles.
 * - Unicode: bloques de media altura con color verdadero (fallback universal).
 *
 * Todos trabajan sobre píxeles RGBA ya reducidos al tamaño de la caja de la
 * terminal, de modo que la transferencia y el dibujado son pequeños.
 */

const CUBE_LEVELS = [0, 51, 102, 153, 204, 255];
const GRAY_LEVELS = 24;

interface PaletteColor {
  r: number;
  g: number;
  b: number;
}

const PALETTE: PaletteColor[] = (() => {
  const colors: PaletteColor[] = [];
  for (const r of CUBE_LEVELS) for (const g of CUBE_LEVELS) for (const b of CUBE_LEVELS) colors.push({ r, g, b });
  for (let i = 0; i < GRAY_LEVELS; i++) {
    const value = Math.round((i * 255) / (GRAY_LEVELS - 1));
    colors.push({ r: value, g: value, b: value });
  }
  return colors;
})();

export interface SixelOptions {
  /** Difuminado Floyd–Steinberg para mejorar degradados en la paleta fija. */
  dither?: boolean;
  quality?: 'high' | 'balanced' | 'fast';
}

function quantizeIndex(r: number, g: number, b: number): { index: number; color: PaletteColor } {
  const ri = Math.max(0, Math.min(5, Math.round(r / 51)));
  const gi = Math.max(0, Math.min(5, Math.round(g / 51)));
  const bi = Math.max(0, Math.min(5, Math.round(b / 51)));
  const cubeIndex = ri * 36 + gi * 6 + bi;
  const cube = PALETTE[cubeIndex]!;
  const cubeDistance = (r - cube.r) ** 2 + (g - cube.g) ** 2 + (b - cube.b) ** 2;

  const grayLevel = Math.max(0, Math.min(GRAY_LEVELS - 1, Math.round(((0.299 * r + 0.587 * g + 0.114 * b) / 255) * (GRAY_LEVELS - 1))));
  const grayIndex = 216 + grayLevel;
  const gray = PALETTE[grayIndex]!;
  const grayDistance = (r - gray.r) ** 2 + (g - gray.g) ** 2 + (b - gray.b) ** 2;

  return grayDistance < cubeDistance ? { index: grayIndex, color: gray } : { index: cubeIndex, color: cube };
}

function quantize(r: number, g: number, b: number): number {
  return quantizeIndex(r, g, b).index;
}

function sixelRun(value: number, count: number): string {
  const char = String.fromCharCode(63 + value);
  if (count >= 4) return `!${count}${char}`;
  return char.repeat(count);
}

/** Codifica RGBA como un flujo SIXEL autocontenido (DCS ... ST). */
export function encodeSixel(image: RgbaImage, options: SixelOptions = {}): string {
  const width = image.width;
  const height = image.height;
  if (width < 1 || height < 1) return '';

  const indexes = new Uint8Array(width * height);
  const used = new Set<number>();
  const useDither = options.dither === true && options.quality !== 'fast';

  if (!useDither) {
    for (let i = 0; i < width * height; i++) {
      const p = i * 4;
      const alpha = image.data[p + 3]!;
      const index = alpha < 128 ? 255 : quantize(image.data[p]!, image.data[p + 1]!, image.data[p + 2]!);
      indexes[i] = index;
      if (index !== 255) used.add(index);
    }
  } else {
    // Error diffusion Floyd–Steinberg sobre la paleta fija 6×6×6 + grises.
    const errors = new Float32Array((width + 2) * 3);
    const nextErrors = new Float32Array((width + 2) * 3);
    for (let y = 0; y < height; y++) {
      nextErrors.fill(0);
      const reverse = y % 2 === 1;
      for (let step = 0; step < width; step++) {
        const x = reverse ? width - 1 - step : step;
        const p = (y * width + x) * 4;
        if (image.data[p + 3]! < 128) {
          indexes[y * width + x] = 255;
          continue;
        }
        const e = (x + 1) * 3;
        const r = Math.max(0, Math.min(255, image.data[p]! + errors[e]!));
        const g = Math.max(0, Math.min(255, image.data[p + 1]! + errors[e + 1]!));
        const b = Math.max(0, Math.min(255, image.data[p + 2]! + errors[e + 2]!));
        const nearest = quantizeIndex(r, g, b);
        indexes[y * width + x] = nearest.index;
        used.add(nearest.index);
        const er = r - nearest.color.r;
        const eg = g - nearest.color.g;
        const eb = b - nearest.color.b;
        const forward = reverse ? -1 : 1;
        const addTo = (buffer: Float32Array, px: number, factor: number): void => {
          if (px < 0 || px >= width) return;
          const off = (px + 1) * 3;
          buffer[off] = buffer[off]! + er * factor;
          buffer[off + 1] = buffer[off + 1]! + eg * factor;
          buffer[off + 2] = buffer[off + 2]! + eb * factor;
        };
        addTo(errors, x + forward, 7 / 16);
        addTo(nextErrors, x - forward, 3 / 16);
        addTo(nextErrors, x, 5 / 16);
        addTo(nextErrors, x + forward, 1 / 16);
      }
      errors.set(nextErrors);
    }
  }
  if (used.size === 0) return '';

  let output = `\x1bP0;1;0q"1;1;${width};${height}`;
  for (const index of [...used].sort((a, b) => a - b)) {
    const color = PALETTE[index]!;
    output += `#${index};2;${Math.round((color.r * 100) / 255)};${Math.round((color.g * 100) / 255)};${Math.round((color.b * 100) / 255)}`;
  }

  const bands = Math.ceil(height / 6);
  for (let band = 0; band < bands; band++) {
    const colorBits = new Map<number, Uint8Array>();
    const rowsInBand = Math.min(6, height - band * 6);
    for (let y = 0; y < rowsInBand; y++) {
      const row = band * 6 + y;
      for (let x = 0; x < width; x++) {
        const index = indexes[row * width + x]!;
        if (index === 255) continue;
        let bits = colorBits.get(index);
        if (!bits) { bits = new Uint8Array(width); colorBits.set(index, bits); }
        bits[x]! |= 1 << y;
      }
    }

    for (const [index, bits] of [...colorBits.entries()].sort((a, b) => a[0] - b[0])) {
      let last = -1;
      for (let x = bits.length - 1; x >= 0; x--) if (bits[x]! !== 0) { last = x; break; }
      if (last < 0) continue;
      output += `#${index}`;
      let x = 0;
      while (x <= last) {
        const value = bits[x]!;
        let run = 1;
        while (x + run <= last && bits[x + run] === value) run++;
        output += sixelRun(value, run);
        x += run;
      }
      output += '$';
    }
    output += '-';
  }

  return `${output}\x1b\\`;
}

/** Borra todas las imágenes colocadas con el protocolo Kitty. */
export function kittyDeleteAll(): string {
  return '\x1b_Ga=d,q=2\x1b\\';
}

/** Codifica un PNG como imagen inline del protocolo Kitty. */
export function encodeKitty(png: Uint8Array, columns: number, rows: number): string {
  const base64 = Buffer.from(png).toString('base64');
  const chunkSize = 4096;
  let output = '';
  for (let offset = 0; offset < base64.length; offset += chunkSize) {
    const payload = base64.slice(offset, offset + chunkSize);
    const isFirst = offset === 0;
    const isLast = offset + chunkSize >= base64.length;
    const params = isFirst
      ? `a=T,f=100,q=2,C=1,c=${columns},r=${rows},m=${isLast ? 0 : 1}`
      : `m=${isLast ? 0 : 1}`;
    output += `\x1b_G${params};${payload}\x1b\\`;
  }
  return output;
}

/** Codifica un PNG como imagen inline de iTerm2 (también usado por WezTerm). */
export function encodeIterm2(png: Uint8Array, columns: number, rows: number, options: { preserveAspectRatio?: boolean } = {}): string {
  const base64 = Buffer.from(png).toString('base64');
  const name = Buffer.from('portada.png', 'utf8').toString('base64');
  const preserve = options.preserveAspectRatio === false ? 0 : 1;
  return `\x1b]1337;File=name=${name};size=${png.length};width=${columns};height=${rows};preserveAspectRatio=${preserve};inline=1:${base64}\x07`;
}

const TRANSPARENT = -1;

/**
 * Convierte RGBA en líneas de bloques Unicode de media altura (`▀`) con color
 * verdadero. Funciona en cualquier terminal que soporte color de 24 bits.
 */
export function renderUnicodeBlock(image: RgbaImage, columns: number, rows: number): string[] {
  const cols = Math.max(1, columns);
  const cellRows = Math.max(1, rows);
  const sampleHeight = cellRows * 2;
  const scale = Math.min(cols / image.width, sampleHeight / image.height);
  const sampleWidth = Math.max(1, Math.min(cols, Math.round(image.width * scale)));
  const sampleRows = Math.max(1, Math.min(sampleHeight, Math.round(image.height * scale)));
  const sampled = downsample(image, sampleWidth, sampleRows);

  const xOffset = Math.floor((cols - sampleWidth) / 2);
  const yOffset = Math.floor((sampleHeight - sampleRows) / 2);
  const lines: string[] = [];

  const pixel = (x: number, y: number): number => {
    const sx = x - xOffset;
    const sy = y - yOffset;
    if (sx < 0 || sy < 0 || sx >= sampled.width || sy >= sampled.height) return TRANSPARENT;
    const p = (sy * sampled.width + sx) * 4;
    return (sampled.data[p + 3]! < 24) ? TRANSPARENT : (sampled.data[p]! << 16) | (sampled.data[p + 1]! << 8) | sampled.data[p + 2]!;
  };

  for (let row = 0; row < cellRows; row++) {
    let line = '';
    for (let col = 0; col < cols; col++) {
      const top = pixel(col, row * 2);
      const bottom = pixel(col, row * 2 + 1);
      if (top === TRANSPARENT && bottom === TRANSPARENT) {
        line += ' ';
      } else if (top === TRANSPARENT) {
        line += `\x1b[38;2;${colorChannels(bottom)}m▄\x1b[39m`;
      } else if (bottom === TRANSPARENT) {
        line += `\x1b[38;2;${colorChannels(top)}m▀\x1b[39m`;
      } else {
        line += `\x1b[38;2;${colorChannels(top)}m\x1b[48;2;${colorChannels(bottom)}m▀\x1b[39m\x1b[49m`;
      }
    }
    lines.push(line);
  }

  return lines;
}

function colorChannels(color: number): string {
  return `${(color >> 16) & 0xff};${(color >> 8) & 0xff};${color & 0xff}`;
}

function downsample(image: RgbaImage, width: number, height: number): RgbaImage {
  if (width === image.width && height === image.height) return image;
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor((y * image.height) / height);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * image.height) / height));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * image.width) / width);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * image.width) / width));
      let r = 0, g = 0, b = 0, a = 0, count = 0;
      for (let sy = y0; sy < y1 && sy < image.height; sy++) {
        for (let sx = x0; sx < x1 && sx < image.width; sx++) {
          const p = (sy * image.width + sx) * 4;
          r += image.data[p]!; g += image.data[p + 1]!; b += image.data[p + 2]!; a += image.data[p + 3]!; count++;
        }
      }
      const index = (y * width + x) * 4;
      out[index] = Math.round(r / count);
      out[index + 1] = Math.round(g / count);
      out[index + 2] = Math.round(b / count);
      out[index + 3] = Math.round(a / count);
    }
  }
  return { width, height, data: out };
}
