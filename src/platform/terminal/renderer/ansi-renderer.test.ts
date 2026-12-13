import { describe, expect, it } from 'bun:test';
import { AnsiRenderer } from './ansi-renderer';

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
