import { describe, expect, it } from 'bun:test';
import { PanelComponent } from './panel';
import { visibleLength, stripAnsi } from '../../../shared/utils/ansi';

describe('panel con borde', () => {
  it('todas las líneas miden exactamente el ancho solicitado', () => {
    const lines = PanelComponent.render({ width: 30, lines: ['hola', 'mundo'] });
    expect(lines).toHaveLength(4);
    for (const line of lines) expect(visibleLength(line)).toBe(30);
  });

  it('recorta contenido largo sin desbordar', () => {
    const lines = PanelComponent.render({ width: 20, lines: ['x'.repeat(200)] });
    for (const line of lines) expect(visibleLength(line)).toBeLessThanOrEqual(20);
    expect(stripAnsi(lines[1]!)).toContain('…');
  });

  it('respeta la altura exacta y rellena filas vacías', () => {
    const lines = PanelComponent.render({ width: 24, height: 6, lines: ['uno'] });
    expect(lines).toHaveLength(6);
    for (const line of lines) expect(visibleLength(line)).toBe(24);
  });

  it('coloca el título dentro del borde superior', () => {
    const lines = PanelComponent.render({ width: 30, lines: [], title: 'Principal' });
    expect(stripAnsi(lines[0]!)).toContain('Principal');
    expect(visibleLength(lines[0]!)).toBe(30);
  });
});
