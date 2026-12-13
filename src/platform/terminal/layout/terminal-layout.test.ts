import { describe, expect, it } from 'bun:test';
import { fitLines, mainPanelWidth, resolveLayout } from './terminal-layout';

describe('diseño adaptable de terminal', () => {
  it('usa el diseño grande con espacio suficiente', () => {
    const layout = resolveLayout(140, 40);
    expect(layout.mode).toBe('large');
    expect(layout.showSidebar).toBe(true);
    expect(layout.showPreview).toBe(true);
    expect(layout.contentWidth).toBe(139);
  });

  it('usa el diseño medio sin vista previa', () => {
    const layout = resolveLayout(90, 26);
    expect(layout.mode).toBe('medium');
    expect(layout.showSidebar).toBe(true);
    expect(layout.showPreview).toBe(false);
  });

  it('reduce a una columna en terminales pequeñas', () => {
    const layout = resolveLayout(60, 18);
    expect(layout.mode).toBe('small');
    expect(layout.showSidebar).toBe(false);
    expect(layout.showPreview).toBe(false);
    expect(layout.contentWidth).toBe(59);
  });

  it('nunca produce anchos negativos aunque la terminal sea diminuta', () => {
    const layout = resolveLayout(10, 3);
    expect(layout.width).toBeGreaterThanOrEqual(40);
    expect(layout.height).toBeGreaterThanOrEqual(12);
    expect(mainPanelWidth(layout)).toBeGreaterThanOrEqual(30);
  });

  it('el área principal conserva un mínimo legible', () => {
    const layout = resolveLayout(108, 30);
    expect(layout.mode).toBe('large');
    expect(mainPanelWidth(layout)).toBeGreaterThanOrEqual(30);
  });

  it('fitLines ajusta alto exacto sin perder contenido', () => {
    expect(fitLines(['a', 'b'], 4)).toEqual(['a', 'b', '', '']);
    expect(fitLines(['a', 'b', 'c'], 2)).toEqual(['a', 'b']);
    expect(fitLines([], 1)).toEqual(['']);
  });
});
