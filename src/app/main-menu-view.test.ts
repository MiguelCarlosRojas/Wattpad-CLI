import { describe, expect, it } from 'bun:test';
import { MainMenuView } from './main-menu-view';
import { KeyPressEvent } from '../shared/types/navigation.types';
import { stripAnsi, visibleLength } from '../shared/utils/ansi';

function key(name: string, ctrl = false): KeyPressEvent {
  return { key: name, ctrl, shift: false, alt: false, raw: name };
}

const factory = () => new MainMenuView(() => {}, false);

describe('menú principal rediseñado', () => {
  it('muestra los grupos solicitados y excluye la bandeja privada', () => {
    const lines = factory().render(140, 40).map(stripAnsi).join('\n');
    for (const group of ['EXPLORAR', 'CREAR', 'ACTIVIDAD', 'CUENTA']) expect(lines).toContain(group);
    expect(lines).toContain('Buscar novelas');
    expect(lines).not.toContain('Comentarios y actividad');
    expect(lines).not.toContain('Inbox');
  });

  it('no desborda el ancho en diseño grande, medio ni pequeño', () => {
    for (const [width, height] of [[140, 40], [90, 26], [60, 18]] as const) {
      const lines = factory().render(width, height);
      expect(lines.length).toBeLessThanOrEqual(height - 1);
      for (const line of lines) expect(visibleLength(line)).toBeLessThanOrEqual(width - 1);
    }
  });

  it('conserva el pie contextual incluso en terminal pequeña', () => {
    const text = factory().render(60, 18).map(stripAnsi).join('\n');
    expect(text).toContain('Navegar');
    expect(text).toContain('Salir');
  });

  it('abre y cierra la ayuda con ? y Esc', () => {
    const view = factory();
    view.handleKey(key('?'));
    expect(view.render(100, 30).map(stripAnsi).join('\n')).toContain('Ayuda');
    view.handleKey(key('escape'));
    expect(view.render(100, 30).map(stripAnsi).join('\n')).not.toContain('Mostrar u ocultar esta ayuda');
  });

  it('navega con flechas y Tab entre secciones', () => {
    const view = factory();
    view.handleKey(key('down'));
    expect(view.render(120, 35).map(stripAnsi).join('\n')).toContain('Tus historias guardadas');
    view.handleKey(key('tab'));
    expect(view.render(120, 35).map(stripAnsi).join('\n')).toContain('Publicaciones remotas');
  });

  it('pide confirmación antes de cerrar sesión y permite cancelar', () => {
    const view = factory();
    view.handleKey(key('up')); // desde el primero al último: Cerrar sesión
    view.handleKey(key('enter'));
    const confirm = view.render(120, 35).map(stripAnsi).join('\n');
    expect(confirm).toContain('¿Confirmar?');
    view.handleKey(key('escape'));
    expect(view.render(120, 35).map(stripAnsi).join('\n')).not.toContain('¿Confirmar?');
  });

  it('mantiene la selección al volver a dibujar', () => {
    const view = factory();
    view.handleKey(key('down'));
    view.handleKey(key('down'));
    view.render(120, 35);
    expect(view.render(120, 35).map(stripAnsi).join('\n')).toContain('Publicaciones remotas');
  });
});
