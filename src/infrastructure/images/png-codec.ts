import { deflateSync, inflateSync } from 'node:zlib';
import { RgbaImage } from '../../shared/types/image.types';

/**
 * Codificador/decodificador PNG mínimo (8 bits, sin entrelazado).
 *
 * Se usa para obtener píxeles RGBA a partir de la salida PNG de Bun.Image
 * (destino: SIXEL y bloques Unicode) y para las pruebas del propio códec.
 * No sustituye a un decodificador general: rechaza formatos que no maneja en
 * lugar de mostrar píxeles incorrectos.
 */

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE: number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table.push(c >>> 0);
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

/** Codifica píxeles RGBA como PNG truecolor de 8 bits. */
export function encodePng(image: RgbaImage): Buffer {
  if (image.width < 1 || image.height < 1) throw new Error('La imagen PNG no puede estar vacía.');
  if (image.data.length !== image.width * image.height * 4) throw new Error('Los píxeles RGBA no coinciden con el tamaño indicado.');

  const header = Buffer.alloc(13);
  header.writeUInt32BE(image.width, 0);
  header.writeUInt32BE(image.height, 4);
  header[8] = 8; // profundidad
  header[9] = 6; // RGBA
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;

  const stride = image.width * 4;
  const raw = Buffer.alloc((stride + 1) * image.height);
  for (let y = 0; y < image.height; y++) {
    raw[y * (stride + 1)] = 0; // filtro "none"
    Buffer.from(image.data.buffer, image.data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }

  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Devuelve las dimensiones declaradas en la cabecera IHDR sin decodificar píxeles. */
export function pngDimensions(buffer: Buffer | Uint8Array): { width: number; height: number } {
  const data = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (data.length < 24 || !data.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('El archivo no es un PNG válido.');
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

interface PngHeader {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  interlace: number;
}

function readHeader(data: Buffer): PngHeader {
  const width = data.readUInt32BE(0);
  const height = data.readUInt32BE(4);
  const bitDepth = data[8]!;
  const colorType = data[9]!;
  const interlace = data[12]!;
  return { width, height, bitDepth, colorType, interlace };
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function unfilter(raw: Buffer, width: number, height: number, bpp: number): Buffer {
  const stride = width * bpp;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const rowStart = y * (stride + 1) + 1;
    const outStart = y * stride;
    const prevStart = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[rowStart + x]!;
      const left = x >= bpp ? out[outStart + x - bpp]! : 0;
      const up = y > 0 ? out[prevStart + x]! : 0;
      const upLeft = y > 0 && x >= bpp ? out[prevStart + x - bpp]! : 0;
      let restored: number;
      switch (filter) {
        case 0: restored = value; break;
        case 1: restored = value + left; break;
        case 2: restored = value + up; break;
        case 3: restored = value + Math.floor((left + up) / 2); break;
        case 4: restored = value + paeth(left, up, upLeft); break;
        default: throw new Error(`Filtro PNG no admitido: ${filter}`);
      }
      out[outStart + x] = restored & 0xff;
    }
  }
  return out;
}

/** Decodifica un PNG truecolor, escala de grises o paleta de 8 bits sin entrelazado. */
export function decodePng(buffer: Buffer | Uint8Array): RgbaImage {
  const data = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (data.length < 8 || !data.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('El archivo no es un PNG válido.');

  let offset = 8;
  let header: PngHeader | null = null;
  let palette: Buffer | null = null;
  let transparency: Buffer | null = null;
  const idat: Buffer[] = [];

  while (offset + 8 <= data.length) {
    const length = data.readUInt32BE(offset);
    const type = data.subarray(offset + 4, offset + 8).toString('ascii');
    const body = data.subarray(offset + 8, offset + 8 + length);
    if (body.length !== length) throw new Error('PNG truncado.');
    offset += 12 + length;

    if (type === 'IHDR') header = readHeader(body);
    else if (type === 'PLTE') palette = Buffer.from(body);
    else if (type === 'tRNS') transparency = Buffer.from(body);
    else if (type === 'IDAT') idat.push(Buffer.from(body));
    else if (type === 'IEND') break;
  }

  if (!header) throw new Error('PNG sin cabecera IHDR.');
  if (header.interlace !== 0) throw new Error('PNG entrelazado no admitido.');
  if (header.bitDepth !== 8) throw new Error(`Profundidad PNG no admitida: ${header.bitDepth}.`);
  if (![0, 2, 3, 4, 6].includes(header.colorType)) throw new Error(`Tipo de color PNG no admitido: ${header.colorType}.`);

  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[header.colorType]!;
  const inflated = inflateSync(Buffer.concat(idat));
  const pixels = unfilter(inflated, header.width, header.height, channels);

  if (header.colorType === 3 && !palette) throw new Error('PNG indexado sin paleta.');

  const rgba = new Uint8Array(header.width * header.height * 4);
  for (let i = 0, p = 0; i < header.width * header.height; i++, p += channels) {
    let r: number, g: number, b: number, a = 255;
    switch (header.colorType) {
      case 0: r = g = b = pixels[p]!; break;
      case 2: r = pixels[p]!; g = pixels[p + 1]!; b = pixels[p + 2]!; break;
      case 3: {
        const index = pixels[p]!;
        r = palette![index * 3] ?? 0;
        g = palette![index * 3 + 1] ?? 0;
        b = palette![index * 3 + 2] ?? 0;
        if (transparency && index < transparency.length) a = transparency[index]!;
        break;
      }
      case 4: r = g = b = pixels[p]!; a = pixels[p + 1]!; break;
      default: r = pixels[p]!; g = pixels[p + 1]!; b = pixels[p + 2]!; a = pixels[p + 3]!; break;
    }
    rgba[i * 4] = r;
    rgba[i * 4 + 1] = g;
    rgba[i * 4 + 2] = b;
    rgba[i * 4 + 3] = a;
  }

  return { width: header.width, height: header.height, data: rgba };
}
