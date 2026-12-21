import { describe, expect, it } from 'bun:test';
import { AnsiRenderer, normalizeFrameLines } from './ansi-renderer';
import { MenuListComponent } from '../components/menu-list';
import { selectionStyle, COLORS } from '../../../shared/constants/colors.constants';
import { stripAnsi, visibleLength, truncateAnsi, wrapText } from '../../../shared/utils/ansi';
import { ImagePlacement } from '../../../shared/types/image.types';

describe('redibujado diferencial', () => {
  it('detecta solo las filas que cambiaron', () => {
    expect(AnsiRenderer.computeChangedRows(['a', 'b', 'c'], ['a', 'B', 'c'])).toEqual([1]);
  });

  it('detecta filas añadidas y eliminadas', () => {
    expect(AnsiRenderer.computeChangedRows(['a'], ['a', 'b'])).toEqual([1]);
    expect(AnsiRenderer.computeChangedRows(['a', 'b'], ['a'])).toEqual([1]);
  });

  it('no marca nada cuando el fotograma es idéntico', () => {
    expect(AnsiRenderer.computeChangedRows(['x', 'y'], ['x', 'y'])).toEqual([]);
  });
});

describe('estabilidad de fotogramas ANSI', () => {
  it('desdobla saltos de línea incrustados en filas independientes', () => {
    expect(normalizeFrameLines(['uno\ndos', 'tres\r\ncuatro', 'cinco'])).toEqual([
      'uno', 'dos', 'tres', 'cuatro', 'cinco',
    ]);
  });

  it('cierra estilos ANSI y borra el resto de cada fila', () => {
    const frame = AnsiRenderer.buildFrameLines([`${COLORS.ORANGE}texto`], 40, 12);
    expect(frame.length).toBe(11);
    expect(frame[0]).toEndWith('\x1b[0m\x1b[K');
    expect(frame[5]).toBe('\x1b[0m\x1b[K');
  });

  it('mide y recorta correctamente emojis, CJK y secuencias OSC/APC', () => {
    expect(visibleLength('\x1b]1337;File=name=a:AAAA\x07ok')).toBe(2);
    expect(visibleLength('\x1b_Ga=T,f=100;AAAA\x1b\\ok')).toBe(2);
    expect(visibleLength('漢a')).toBe(3);
    expect(visibleLength('⏳')).toBe(2);
    const clipped = truncateAnsi(`${COLORS.BOLD}hola mundo muy largo${COLORS.RESET}`, 10);
    expect(visibleLength(clipped)).toBeLessThanOrEqual(10);
    expect(clipped).toContain('\x1b[0m');
  });

  it('wrapText nunca devuelve saltos de línea internos', () => {
    const wrapped = wrapText('línea uno\nlínea dos con varias palabras largas para ajustar', 18);
    expect(wrapped.length).toBeGreaterThan(2);
    for (const line of wrapped) {
      expect(line).not.toContain('\n');
      expect(visibleLength(line)).toBeLessThanOrEqual(18);
    }
  });

  it('descarta colocaciones gráficas fuera del viewport útil', () => {
    const make = (row: number, heightCells: number, column = 2): ImagePlacement => ({
      row, column, heightCells, widthCells: 10, protocol: 'sixel', payload: '\x1bP0q\x1b\\',
    });
    const clamped = AnsiRenderer.clampPlacements([
      make(-2, 4),
      make(2, 4),
      make(10, 5), // se desborda si targetRowCount = 12
      make(2, 4, 85),
    ], 80, 12);
    expect(clamped).toHaveLength(1);
    expect(clamped[0]?.row).toBe(2);
  });

  it('renderiza 50 cambios de selección sin duplicar filas ni variar la altura', () => {
    const items = [
      { id: '1', label: 'Buscar novelas' },
      { id: '2', label: 'Mi biblioteca' },
      { id: '3', label: 'Mis historias' },
      { id: '4', label: 'Mi perfil' },
    ];
    let prev: string[] = [];
    for (let step = 0; step < 50; step++) {
      const idx = step % items.length;
      const lines = MenuListComponent.render(items, idx, { indent: 2, extraSpacing: false });
      const frame = AnsiRenderer.buildFrameLines(lines, 60, 12);
      expect(frame).toHaveLength(11);
      const plain = frame.map(stripAnsi).join('\n');
      expect(plain.match(/Buscar novelas/g)?.length).toBe(1);
      expect(plain.match(/Mi perfil/g)?.length).toBe(1);
      expect(plain.match(/❯/g)?.length).toBe(1);
      if (prev.length > 0) {
        const changed = AnsiRenderer.computeChangedRows(prev, frame);
        expect(changed.length).toBeLessThanOrEqual(2);
      }
      prev = frame;
    }
  });

  it('usa resalte TrueColor o inverso según las capacidades del entorno', () => {
    expect(selectionStyle({ WT_SESSION: '1' })).toContain(COLORS.SELECT_BG);
    expect(selectionStyle({ TERM: 'xterm', NO_COLOR: '' })).toContain(COLORS.INVERSE);
    expect(selectionStyle({ WT_SESSION: '1', NO_COLOR: '1' })).toContain(COLORS.INVERSE);
  });
});
