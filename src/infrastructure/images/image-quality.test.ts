import { afterEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RgbaImage } from '../../shared/types/image.types';
import { ImageService } from './image-service';
import {
  CELL_HEIGHT_PX,
  CELL_WIDTH_PX,
  downsampleRgba,
  fitInside,
  renderCacheKey,
  resolveCellGeometry,
} from './image-geometry';
import { encodeIterm2, encodeKitty, encodeSixel, renderUnicodeBlock } from './image-encoders';
import { decodePng, encodePng, pngDimensions } from './png-codec';
import { preparePng, prepareRgba, probeImageMetadata } from './image-decoder';
import { FileManager } from '../filesystem/file-manager';
import { resetTerminalGraphicsCache } from '../../platform/terminal/graphics/terminal-capabilities';
import { ImagePreviewView } from '../../features/images/image-preview-view';
import { stripAnsi, visibleLength } from '../../shared/utils/ansi';

const IMG_URL = 'https://img.wattpad.com/e21eb88840d76626be681785c538a3413e83f2b7/68747470733a2f2f73332e616d617a6f6e6177732e636f6d2f77617474706164';
const originalFetch = globalThis.fetch;
const originalRoot = (FileManager as any).rootDir;
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattpad-image-quality-'));
  tempDirs.push(dir);
  return dir;
}

/** Imagen tipo fotografía: degradado, zonas de color y transparencia parcial. */
function gradient(width: number, height: number): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const fx = x / Math.max(1, width - 1);
      const fy = y / Math.max(1, height - 1);
      data[p] = Math.round(255 * fx);
      data[p + 1] = Math.round(255 * (0.5 + 0.5 * Math.sin(fy * Math.PI * 3)));
      data[p + 2] = Math.round(255 * (1 - fx) * (0.4 + 0.6 * fy));
      data[p + 3] = x < 2 && y < 2 ? 0 : 255;
    }
  }
  return { width, height, data };
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.WATTPAD_IMAGE_PROTOCOL;
  delete process.env.WATTPAD_CELL_WIDTH_PX;
  delete process.env.WATTPAD_CELL_HEIGHT_PX;
  (FileManager as any).rootDir = originalRoot;
  ImageService.resetForTests();
  resetTerminalGraphicsCache();
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('geometría de celdas y claves de caché', () => {
  it('usa 8×16 por defecto y respeta overrides válidos de píxeles por celda', () => {
    expect(resolveCellGeometry({})).toEqual({ width: CELL_WIDTH_PX, height: CELL_HEIGHT_PX, source: 'default' });
    expect(resolveCellGeometry({ WATTPAD_CELL_WIDTH_PX: '10', WATTPAD_CELL_HEIGHT_PX: '20' })).toEqual({ width: 10, height: 20, source: 'override' });
    expect(resolveCellGeometry({ WATTPAD_CELL_WIDTH_PX: '1', WATTPAD_CELL_HEIGHT_PX: '999' })).toEqual({ width: 8, height: 16, source: 'default' });
    expect(resolveCellGeometry({ WATTPAD_CELL_WIDTH_PX: 'abc', WATTPAD_CELL_HEIGHT_PX: '20' })).toEqual({ width: 8, height: 16, source: 'default' });
  });

  it('la clave de caché incluye protocolo, caja, geometría de celda y calidad', () => {
    const base = { url: IMG_URL, protocol: 'sixel', columns: 40, rows: 16, cellWidthPx: 8, cellHeightPx: 16, quality: 'high' };
    const key = renderCacheKey(base);
    expect(key).toBe(`sixel|40x16|8x16|high|${IMG_URL}`);
    expect(renderCacheKey({ ...base, protocol: 'kitty' })).not.toBe(key);
    expect(renderCacheKey({ ...base, columns: 20 })).not.toBe(key);
    expect(renderCacheKey({ ...base, rows: 8 })).not.toBe(key);
    expect(renderCacheKey({ ...base, cellWidthPx: 10 })).not.toBe(key);
    expect(renderCacheKey({ ...base, quality: 'fast' })).not.toBe(key);
  });

  it('ImageService.buildCacheKey refleja geometría real y protocolo', () => {
    process.env.WATTPAD_CELL_WIDTH_PX = '12';
    process.env.WATTPAD_CELL_HEIGHT_PX = '24';
    const key = ImageService.buildCacheKey(IMG_URL, { columns: 30, rows: 10 }, 'kitty');
    expect(key).toContain('12x24');
    expect(key).toContain('kitty');
    delete process.env.WATTPAD_CELL_WIDTH_PX;
    delete process.env.WATTPAD_CELL_HEIGHT_PX;
    const fallback = ImageService.buildCacheKey(IMG_URL, { columns: 30, rows: 10 }, 'kitty');
    expect(fallback).toContain('8x16');
    expect(fallback).not.toBe(key);
  });

  it('fitInside conserva proporción y nunca amplía por defecto', () => {
    expect(fitInside(16, 12, 100, 100)).toEqual({ width: 16, height: 12 });
    expect(fitInside(1600, 2400, 320, 256)).toEqual({ width: 171, height: 256 });
    expect(fitInside(16, 12, 100, 100, true)).toEqual({ width: 100, height: 75 });
    expect(fitInside(0, 0, 10, 10)).toEqual({ width: 1, height: 1 });
  });
});

describe('pipeline real de imágenes PNG, JPEG y WebP', () => {
  it('decodifica formatos reales con Bun.Image y conserva dimensiones y algoritmo', async () => {
    const source = gradient(96, 64);
    const png = encodePng(source);
    const jpeg = Buffer.from(await new (Bun as any).Image(png).jpeg({ quality: 85 }).bytes());
    const webp = Buffer.from(await new (Bun as any).Image(png).webp({ quality: 85 }).bytes());

    for (const [bytes, contentType, format] of [
      [png, 'image/png', 'PNG'],
      [jpeg, 'image/jpeg', 'JPEG'],
      [webp, 'image/webp', 'WebP'],
    ] as const) {
      const meta = await probeImageMetadata(bytes, contentType);
      expect(meta.width).toBe(96);
      expect(meta.height).toBe(64);
      expect(meta.format).toBe(format);
      expect(meta.decoder).toBe('Bun.Image');

      const prepared = await preparePng(bytes, 48, 48);
      expect(prepared.width).toBe(48);
      expect(prepared.height).toBe(32);
      expect(prepared.algorithm).toBe('lanczos3');
      expect(prepared.decoder).toBe('Bun.Image');
      expect(pngDimensions(prepared.png)).toEqual({ width: 48, height: 32 });

      const rgba = await prepareRgba(bytes, 48, 48);
      expect(rgba.width).toBe(48);
      expect(rgba.height).toBe(32);
    }
  });

  it('no amplía una imagen pequeña al prepararla para una caja mayor', async () => {
    const small = encodePng(gradient(10, 14));
    const prepared = await preparePng(small, 200, 200);
    expect(prepared.width).toBe(10);
    expect(prepared.height).toBe(14);
    expect(prepared.algorithm).toBe('lanczos3');
  });

  it('reduce con promedio ponderado en el respaldo sin Bun.Image', () => {
    const source = gradient(20, 20);
    const reduced = downsampleRgba(source, 5, 5);
    expect(reduced.width).toBe(5);
    expect(reduced.height).toBe(5);
    expect(reduced.data.length).toBe(100);
  });
});

describe('codificadores por protocolo y calidad', () => {
  const image = gradient(24, 16);
  const png = encodePng(image);

  it('SIXEL usa paleta fija de hasta 240 colores y dither opcional determinista', () => {
    const dithered = encodeSixel(image, { dither: true, quality: 'high' });
    const again = encodeSixel(image, { dither: true, quality: 'high' });
    const plain = encodeSixel(image, { dither: false });
    expect(dithered).toBe(again);
    expect(dithered).not.toBe(plain);
    expect(dithered.startsWith('\x1bP0;1;0q')).toBe(true);
    expect(dithered.endsWith('\x1b\\')).toBe(true);
    expect(dithered).toContain('"1;1;24;16');
    const defined = new Set([...dithered.matchAll(/#(\d+);2;/g)].map((m) => m[1]));
    expect(defined.size).toBeGreaterThan(4);
    expect(defined.size).toBeLessThanOrEqual(240);
    // En calidad rápida no se aplica dithering aunque se solicite.
    expect(encodeSixel(image, { dither: true, quality: 'fast' })).toBe(plain);
  });

  it('SIXEL omite transparencia total y conserva bordes opacos', () => {
    const transparent = { width: 4, height: 4, data: new Uint8Array(64) };
    expect(encodeSixel(transparent, { dither: true })).toBe('');
    const edge = gradient(8, 8);
    expect(encodeSixel(edge, { dither: true, quality: 'balanced' }).length).toBeGreaterThan(50);
  });

  it('Kitty transmite PNG real en base64 con celdas y sin pérdida', () => {
    const kitty = encodeKitty(png, 12, 8);
    expect(kitty).toContain('\x1b_Ga=T,f=100,q=2,C=1,c=12,r=8,m=0;');
    const payload = kitty.match(/;(.*?)\x1b\\/)![1]!;
    const decoded = Buffer.from(payload, 'base64');
    expect(decoded.equals(Buffer.from(png))).toBe(true);
    expect(decodePng(decoded).width).toBe(24);
  });

  it('iTerm2 declara tamaño, aspect ratio y PNG inline íntegro', () => {
    const iterm = encodeIterm2(png, 12, 8);
    expect(iterm).toContain('size=' + png.length);
    expect(iterm).toContain('width=12;height=8;preserveAspectRatio=1;inline=1:');
    const payload = iterm.split(':').pop()!.replace('\x07', '');
    expect(Buffer.from(payload, 'base64').equals(Buffer.from(png))).toBe(true);
    expect(encodeIterm2(png, 12, 8, { preserveAspectRatio: false })).toContain('preserveAspectRatio=0');
  });

  it('Unicode es un fallback de bloques de media altura claramente distinto de gráficos', () => {
    const lines = renderUnicodeBlock(image, 16, 6);
    expect(lines.length).toBe(6);
    for (const line of lines) expect(visibleLength(line)).toBeLessThanOrEqual(16);
    expect(lines.join('')).toContain('▀');
    // Conserva transparencia del primer bloque superior izquierdo (2x2 transparente).
    expect(stripAnsi(lines[0]!).startsWith(' ')).toBe(true);
  });
});

describe('ImageService extremo a extremo con caché y diagnóstico', () => {
  function setupNetwork(bytes: Uint8Array, contentType: string): { calls: string[] } {
    (FileManager as any).rootDir = makeTempDir();
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(Buffer.from(bytes), { status: 200, headers: { 'content-type': contentType } });
    }) as unknown as typeof fetch;
    return { calls };
  }

  async function waitFor<T>(getter: () => T, done: (value: T) => boolean, timeoutMs = 5000): Promise<T> {
    const started = Date.now();
    let value = getter();
    while (!done(value) && Date.now() - started < timeoutMs) {
      await new Promise((r) => setTimeout(r, 10));
      value = getter();
    }
    return value;
  }

  it('produce gráficos con diagnóstico completo y reutiliza caché de memoria', async () => {
    const source = gradient(320, 480);
    const png = encodePng(source);
    setupNetwork(png, 'image/png');
    process.env.WATTPAD_IMAGE_PROTOCOL = 'sixel';
    process.env.WATTPAD_CELL_WIDTH_PX = '10';
    process.env.WATTPAD_CELL_HEIGHT_PX = '20';
    resetTerminalGraphicsCache();
    ImageService.configureRuntime({ quality: 'high', cacheTtlDays: 7 });

    let ready = false;
    const box = { columns: 30, rows: 10 };
    const first = ImageService.get(IMG_URL, box, { kind: 'cover', onReady: () => { ready = true; } });
    expect(first.kind).toBe('pending');
    const visual = await waitFor(
      () => ImageService.get(IMG_URL, box, { kind: 'cover' }),
      (v) => v.kind === 'graphics',
    );
    expect(visual.kind).toBe('graphics');
    if (visual.kind !== 'graphics') return;
    expect(['sixel', 'kitty', 'iterm2']).toContain(visual.protocol);
    expect(visual.protocol).toBe('sixel');
    expect(visual.sourceWidth).toBe(320);
    expect(visual.sourceHeight).toBe(480);
    // Caja 30x10 celdas × 10x20 px = 300x200 px objetivo; sin ampliación y proporcional.
    expect(visual.renderedWidth).toBeLessThanOrEqual(300);
    expect(visual.renderedHeight).toBeLessThanOrEqual(200);
    expect(visual.renderedWidth! / visual.renderedHeight!).toBeCloseTo(320 / 480, 1);
    expect(visual.decoder).toBe('Bun.Image');
    expect(visual.algorithm).toBe('lanczos3');
    expect(visual.imageFormat).toBe('PNG');
    expect(visual.cellWidthPx).toBe(10);
    expect(visual.cellHeightPx).toBe(20);
    expect(visual.cellGeometrySource).toBe('override');
    expect(visual.colors).toBe(240);
    expect(visual.quality).toBe('alta');
    expect(visual.limitations).toBeTruthy();
    expect(visual.fromCache).toBe(false);
    expect(visual.widthCells).toBeLessThanOrEqual(box.columns);

    const cached = ImageService.get(IMG_URL, box, { kind: 'cover' });
    expect(cached.kind).toBe('graphics');
    if (cached.kind === 'graphics') expect(cached.payload).toBe(visual.payload);
    expect(ready).toBe(true);
  });

  it('cambiar protocolo o geometría no reutiliza la representación anterior', async () => {
    const png = encodePng(gradient(160, 160));
    const { calls } = setupNetwork(png, 'image/png');
    process.env.WATTPAD_IMAGE_PROTOCOL = 'kitty';
    resetTerminalGraphicsCache();
    ImageService.configureRuntime({ quality: 'high', cacheTtlDays: 7 });
    const box = { columns: 20, rows: 8 };
    ImageService.get(IMG_URL, box, { kind: 'avatar' });
    const kitty = await waitFor(() => ImageService.get(IMG_URL, box, { kind: 'avatar' }), (v) => v.kind === 'graphics');
    expect(kitty.kind).toBe('graphics');
    if (kitty.kind === 'graphics') {
      expect(kitty.protocol).toBe('kitty');
      expect(kitty.payload).toContain('\x1b_Ga=T');
      expect(kitty.colors).toBeUndefined();
    }
    expect(calls.length).toBeGreaterThanOrEqual(1);

    process.env.WATTPAD_IMAGE_PROTOCOL = 'iterm2';
    resetTerminalGraphicsCache();
    ImageService.get(IMG_URL, box, { kind: 'avatar' });
    const iterm = await waitFor(() => ImageService.get(IMG_URL, box, { kind: 'avatar' }), (v) => v.kind === 'graphics');
    expect(iterm.kind).toBe('graphics');
    if (iterm.kind === 'graphics') {
      expect(iterm.protocol).toBe('iterm2');
      expect(iterm.payload).toContain('preserveAspectRatio=1');
    }

    // Con geometría de celda distinta se genera otra variante renderizada.
    process.env.WATTPAD_IMAGE_PROTOCOL = 'sixel';
    process.env.WATTPAD_CELL_WIDTH_PX = '16';
    process.env.WATTPAD_CELL_HEIGHT_PX = '32';
    resetTerminalGraphicsCache();
    ImageService.get(IMG_URL, box, { kind: 'avatar' });
    const sixel = await waitFor(() => ImageService.get(IMG_URL, box, { kind: 'avatar' }), (v) => v.kind === 'graphics');
    expect(sixel.kind).toBe('graphics');
    if (sixel.kind === 'graphics') {
      expect(sixel.protocol).toBe('sixel');
      expect(sixel.cellWidthPx).toBe(16);
      expect(sixel.cellHeightPx).toBe(32);
      expect(sixel.cellGeometrySource).toBe('override');
    }
  });

  it('Unicode se etiqueta como fallback y mantiene diagnóstico', async () => {
    const png = encodePng(gradient(120, 90));
    setupNetwork(png, 'image/png');
    process.env.WATTPAD_IMAGE_PROTOCOL = 'unicode';
    resetTerminalGraphicsCache();
    const box = { columns: 24, rows: 10 };
    ImageService.get(IMG_URL, box, { kind: 'chapter' });
    const visual = await waitFor(() => ImageService.get(IMG_URL, box, { kind: 'chapter' }), (v) => v.kind === 'unicode');
    expect(visual.kind).toBe('unicode');
    if (visual.kind === 'unicode') {
      expect(visual.lines.length).toBeGreaterThanOrEqual(1);
      expect(visual.lines.length).toBeLessThanOrEqual(box.rows);
      expect(visual.limitations).toContain('Unicode');
      expect(visual.quality).toBe('alta');
      expect(visual.algorithm).toBe('lanczos3');
    }
  });

  it('la vista previa muestra el diagnóstico y respeta el fotograma en terminal pequeña', async () => {
    const png = encodePng(gradient(320, 480));
    setupNetwork(png, 'image/png');
    process.env.WATTPAD_IMAGE_PROTOCOL = 'sixel';
    resetTerminalGraphicsCache();
    const view = new ImagePreviewView({ title: 'Historia de prueba', subtitle: 'Portada real', coverUrl: IMG_URL, kind: 'cover' }, () => {});
    view.render(140, 40);
    await waitFor(() => {
      ImageService.get(IMG_URL, { columns: 60, rows: 20 }, { kind: 'cover' });
      return true;
    }, () => true);
    // Esperar a que la descarga iniciada por la vista esté lista en memoria.
    await waitFor(() => ImageService.get(IMG_URL, { columns: 60, rows: 20 }, { kind: 'cover' }), (v) => v.kind === 'graphics');
    const frame = view.render(140, 40);
    const text = frame.map(stripAnsi).join('\n');
    expect(frame.length).toBe(39);
    expect(text).toContain('Diagnóstico de imagen');
    expect(text).toContain('Protocolo: SIXEL');
    expect(text).toContain('Origen: 320×480 px');
    expect(text).toContain('formato PNG');
    expect(text).toContain('decoder Bun.Image');
    expect(text).toContain('Renderizado:');
    expect(text).toContain('Celda: 8×16 px (default)');
    expect(text).toContain('algoritmo lanczos3');
    expect(text).toContain('colores 240');
    expect(text).toContain('calidad alta');
    expect(text).toContain('Limitaciones:');

    const small = view.render(40, 12);
    expect(small.length).toBe(11);
    for (const line of small) expect(visibleLength(line)).toBeLessThanOrEqual(40);
  });

  it('un fallo de red se reporta con diagnóstico claro sin bloquear la vista', async () => {
    (FileManager as any).rootDir = makeTempDir();
    globalThis.fetch = (async () => {
      throw new Error('sin conexión');
    }) as unknown as typeof fetch;
    process.env.WATTPAD_IMAGE_PROTOCOL = 'sixel';
    resetTerminalGraphicsCache();
    const box = { columns: 20, rows: 8 };
    ImageService.get(IMG_URL, box, { kind: 'cover' });
    const visual = await waitFor(() => ImageService.get(IMG_URL, box, { kind: 'cover' }), (v) => v.kind === 'error', 8000);
    expect(visual.kind).toBe('error');
    if (visual.kind === 'error') {
      expect((visual.message || '').length).toBeGreaterThan(0);
      expect(visual.decoder).toBeTruthy();
      expect(visual.cellGeometrySource).toBe('default');
      expect(visual.limitations).toBeTruthy();
    }
  });
});
