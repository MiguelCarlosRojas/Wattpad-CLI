import { afterEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ImageDiskCache } from './image-cache';
import { ImageFetcher, sniffImageType } from './image-fetcher';
import { normalizeImageUrl, isWattpadImageUrl, getHighResCandidates } from './image-source';
import { decodePng, encodePng, pngDimensions } from './png-codec';
import { downsampleRgba, fitInside } from './image-geometry';
import { encodeIterm2, encodeKitty, encodeSixel, renderUnicodeBlock } from './image-encoders';
import { RgbaImage } from '../../shared/types/image.types';
import { visibleLength } from '../../shared/utils/ansi';

const tempDirs: string[] = [];
function tempCache(): ImageDiskCache {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattpad-images-'));
  tempDirs.push(dir);
  return new ImageDiskCache(dir);
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function solid(width: number, height: number, rgba: [number, number, number, number]): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set(rgba, i * 4);
  return { width, height, data };
}

const COVER_1024 = 'https://img.wattpad.com/cover/403307349-1024-k1.jpg';

describe('URLs de imágenes de Wattpad', () => {
  it('reduce la variante de la portada al tamaño necesario', () => {
    const url = normalizeImageUrl(COVER_1024, 512);
    expect(url).toContain('/cover/403307349-512-k1.jpg');
    expect(url).not.toContain('-1024-');
  });

  it('no amplía una portada que ya es pequeña', () => {
    const small = 'https://img.wattpad.com/cover/403307349-256-k1.jpg';
    expect(normalizeImageUrl(small, 512)).toBe(small);
  });

  it('rechaza dominios y protocolos ajenos', () => {
    expect(normalizeImageUrl('https://example.com/cover/1-512-k.jpg', 512)).toBeNull();
    expect(normalizeImageUrl('http://img.wattpad.com/cover/1-512-k.jpg', 512)).toBeNull();
    expect(normalizeImageUrl('https://img.wattpad.com/cover/1-512-k.txt', 512)).toBeNull();
  });

  it('acepta avatares alojados en Wattpad sin reescribir la ruta', () => {
    const avatar = 'https://img.wattpad.com/useravatar/reader.256.jpg';
    expect(isWattpadImageUrl(avatar)).toBe(true);
    expect(normalizeImageUrl(avatar, 256)).toBe(avatar);
  });

  it('acepta imágenes de capítulos servidas por el proxy oficial sin extensión', () => {
    const chapterImg = 'https://img.wattpad.com/e21eb88840d76626be681785c538a3413e83f2b7/68747470733a2f2f73332e616d617a6f6e6177732e636f6d2f77617474706164';
    expect(isWattpadImageUrl(chapterImg)).toBe(true);
    expect(isWattpadImageUrl('https://evil.example/e21eb88840d76626be681785c538a3413e83f2b7/6874747073')).toBe(false);
    expect(getHighResCandidates(chapterImg)).toEqual([chapterImg]);
  });

  it('prioriza variantes HD reales para portadas y avatares de Wattpad', () => {
    const cover256 = 'https://img.wattpad.com/cover/333851575-256-k703726.jpg';
    expect(getHighResCandidates(cover256)).toEqual([
      'https://img.wattpad.com/cover/333851575-512-k703726.jpg',
      cover256,
    ]);

    const avatar128 = 'https://img.wattpad.com/useravatar/reader.128.198625.jpg';
    expect(getHighResCandidates(avatar128)).toEqual([
      'https://img.wattpad.com/useravatar/reader.512.198625.jpg',
      'https://img.wattpad.com/useravatar/reader.256.198625.jpg',
      avatar128,
    ]);
  });

  it('fetchBest usa la variante HD y cae al original si la superior falla', async () => {
    const cache = tempCache();
    const png = encodePng(solid(4, 4, [20, 40, 60, 255]));
    const avatar128 = 'https://img.wattpad.com/useravatar/reader.128.198625.jpg';
    const tried: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      tried.push(url);
      if (url.includes('.512.')) return new Response('missing', { status: 404 });
      return new Response(new Uint8Array(png), { status: 200, headers: { 'content-type': 'image/png' } });
    }) as unknown as typeof fetch;

    const result = await ImageFetcher.fetchBest(avatar128, { cache, fetchImpl });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.sourceUrl).toContain('.256.');
    expect(tried).toHaveLength(2);
  });

  it('guarda y recupera dimensiones reales en los metadatos de caché', () => {
    const cache = tempCache();
    const bytes = encodePng(solid(8, 12, [10, 20, 30, 255]));
    cache.write(COVER_1024, bytes, 'image/png', new Date(), { width: 512, height: 800 });
    const read = cache.read(COVER_1024);
    expect(read?.width).toBe(512);
    expect(read?.height).toBe(800);
  });
});

describe('caché de imágenes', () => {
  it('usa una clave SHA-256 estable por URL', () => {
    const cache = tempCache();
    expect(cache.keyFor(COVER_1024)).toMatch(/^[a-f0-9]{64}$/);
    expect(cache.keyFor(COVER_1024)).toBe(cache.keyFor(COVER_1024));
    expect(cache.keyFor(COVER_1024)).not.toBe(cache.keyFor(`${COVER_1024}?v=2`));
  });

  it('guarda y recupera los bytes con sus metadatos', () => {
    const cache = tempCache();
    const bytes = encodePng(solid(2, 2, [255, 0, 0, 255]));
    const written = cache.write(COVER_1024, bytes, 'image/png');
    const read = cache.read(COVER_1024);
    expect(read?.bytes.equals(bytes)).toBe(true);
    expect(read?.contentType).toBe('image/png');
    expect(fs.existsSync(written.path)).toBe(true);
    expect(cache.stats().entries).toBe(1);
    expect(cache.stats().bytes).toBe(bytes.length);
  });

  it('ignora entradas expiradas pero conserva la copia obsoleta', () => {
    const cache = tempCache();
    cache.write(COVER_1024, encodePng(solid(1, 1, [0, 0, 0, 255])), 'image/png');
    expect(cache.read(COVER_1024, -1)).toBeNull();
    expect(cache.readStale(COVER_1024)).not.toBeNull();
  });
});

describe('descarga de imágenes', () => {
  it('no vuelve a descargar una portada ya guardada', async () => {
    const cache = tempCache();
    const png = encodePng(solid(4, 4, [10, 20, 30, 255]));
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response(new Uint8Array(png), { status: 200, headers: { 'content-type': 'image/png' } });
    }) as unknown as typeof fetch;

    const first = await ImageFetcher.fetch(COVER_1024, { targetPixels: 512, cache, fetchImpl });
    expect(first.ok).toBe(true);

    const failing = (async () => {
      throw new Error('no debería descargarse');
    }) as unknown as typeof fetch;
    const second = await ImageFetcher.fetch(COVER_1024, { targetPixels: 512, cache, fetchImpl: failing });
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.fromCache).toBe(true);
      expect(second.bytes.length).toBe(png.length);
    }
    expect(calls).toBe(1);
  });

  it('rechaza contenido que no es una imagen real', async () => {
    const cache = tempCache();
    const fetchImpl = (async () =>
      new Response('<html>no soy una imagen</html>', {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      })) as unknown as typeof fetch;

    const result = await ImageFetcher.fetch(COVER_1024, { targetPixels: 512, cache, fetchImpl });
    expect(result.ok).toBe(false);
    expect(cache.stats().entries).toBe(0);
  });

  it('rechaza un tamaño declarado mayor que el límite', async () => {
    const cache = tempCache();
    const png = encodePng(solid(1, 1, [255, 255, 255, 255]));
    const fetchImpl = (async () => ({
      ok: true,
      status: 200,
      url: '',
      headers: new Headers({ 'content-type': 'image/png', 'content-length': '99999999' }),
      body: null,
      arrayBuffer: async () => png,
    }) as unknown as Response) as unknown as typeof fetch;

    const result = await ImageFetcher.fetch(COVER_1024, { targetPixels: 512, cache, fetchImpl, maxBytes: 1024 });
    expect(result.ok).toBe(false);
  });

  it('rechaza redirecciones fuera de Wattpad', async () => {
    const cache = tempCache();
    const png = encodePng(solid(1, 1, [0, 255, 0, 255]));
    const fetchImpl = (async () => ({
      ok: true,
      status: 200,
      url: 'https://evil.example/portada.png',
      headers: new Headers({ 'content-type': 'image/png' }),
      body: null,
      arrayBuffer: async () => png,
    }) as unknown as Response) as unknown as typeof fetch;

    const result = await ImageFetcher.fetch(COVER_1024, { targetPixels: 512, cache, fetchImpl });
    expect(result.ok).toBe(false);
  });

  it('rechaza URLs externas sin hacer red', async () => {
    const cache = tempCache();
    let called = false;
    const fetchImpl = (async () => {
      called = true;
      return new Response('', { status: 200 });
    }) as unknown as typeof fetch;
    const result = await ImageFetcher.fetch('https://example.com/x.png', { cache, fetchImpl });
    expect(result.ok).toBe(false);
    expect(called).toBe(false);
  });

  it('reconoce los bytes mágicos admitidos', () => {
    expect(sniffImageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(sniffImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImageType(Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))).toBe('image/gif');
    expect(sniffImageType(Buffer.from('RIFFxxxxWEBP', 'ascii'))).toBe('image/webp');
    expect(sniffImageType(Buffer.from('texto plano', 'utf8'))).toBeNull();
  });
});

describe('códec PNG y geometría', () => {
  it('codifica y decodifica píxeles RGBA sin pérdida', () => {
    const source = solid(2, 2, [12, 34, 56, 255]);
    source.data.set([1, 2, 3, 4], 0);
    const png = encodePng(source);
    expect(pngDimensions(png)).toEqual({ width: 2, height: 2 });
    const decoded = decodePng(png);
    expect(decoded.width).toBe(2);
    expect(decoded.height).toBe(2);
    expect(Array.from(decoded.data)).toEqual(Array.from(source.data));
  });

  it('rechaza archivos que no son PNG', () => {
    expect(() => decodePng(Buffer.from('GIF89a', 'ascii'))).toThrow();
  });

  it('calcula el tamaño sin ampliar y reduce promediando', () => {
    expect(fitInside(256, 400, 160, 128)).toEqual({ width: 82, height: 128 });
    expect(fitInside(10, 10, 100, 100)).toEqual({ width: 10, height: 10 });
    const reduced = downsampleRgba(solid(4, 4, [100, 150, 200, 255]), 2, 2);
    expect(reduced.width).toBe(2);
    expect(reduced.height).toBe(2);
    expect(Array.from(reduced.data.slice(0, 4))).toEqual([100, 150, 200, 255]);
  });
});

describe('codificadores de terminal', () => {
  const image = solid(6, 6, [255, 0, 0, 255]);

  it('genera un flujo SIXEL autocontenido', () => {
    const sixel = encodeSixel(image);
    expect(sixel.startsWith('\x1bP0;1;0q')).toBe(true);
    expect(sixel.endsWith('\x1b\\')).toBe(true);
    expect(sixel).toContain('"1;1;6;6');
    expect(sixel).toContain('#180;2;100;0;0');
  });

  it('no genera SIXEL para una imagen totalmente transparente', () => {
    expect(encodeSixel(solid(4, 4, [0, 0, 0, 0]))).toBe('');
  });

  it('genera una imagen inline de Kitty y de iTerm2', () => {
    const png = encodePng(image);
    const kitty = encodeKitty(png, 6, 3);
    expect(kitty).toContain('\x1b_Ga=T');
    expect(kitty).toContain('f=100');
    expect(kitty.endsWith('\x1b\\')).toBe(true);

    const iterm = encodeIterm2(png, 6, 3);
    expect(iterm.startsWith('\x1b]1337;File=')).toBe(true);
    expect(iterm.endsWith('\x07')).toBe(true);
  });

  it('dibuja el fallback Unicode con el tamaño pedido', () => {
    const lines = renderUnicodeBlock(image, 10, 4);
    expect(lines.length).toBe(4);
    for (const line of lines) expect(visibleLength(line)).toBe(10);
    expect(lines.join('')).toContain('▀');
  });
});
