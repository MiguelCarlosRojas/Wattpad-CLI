import { describe, expect, it } from 'bun:test';
import { KeyboardListener, parseInputChunk, parseSgrMouse } from './keyboard-listener';
import { supportsMouseTracking, MOUSE_ENABLE_SEQ, MOUSE_DISABLE_SEQ } from '../terminal-adapter';

describe('teclado y mouse SGR', () => {
  it('interpreta rueda arriba y rueda abajo en modo SGR', () => {
    const up = parseSgrMouse('\x1b[<64;12;8M');
    expect(up).toEqual({ type: 'wheel-up', button: 64, column: 12, row: 8 });
    const down = parseSgrMouse('\x1b[<65;12;8M');
    expect(down).toEqual({ type: 'wheel-down', button: 65, column: 12, row: 8 });
  });

  it('separa ráfagas coalescidas de flechas y rueda sin perder eventos', () => {
    const chunk = '\x1b[B\x1b[B\x1b[<65;20;10M\x1b[<64;20;10M\x1b[A';
    const { events, remainder } = parseInputChunk(chunk);
    expect(remainder).toBe('');
    expect(events.map((e) => e.key)).toEqual(['down', 'down', 'wheel-down', 'wheel-up', 'up']);
  });

  it('retiene secuencias ANSI cortadas entre chunks', () => {
    const first = parseInputChunk('a\x1b[<65;');
    expect(first.events.map((e) => e.key)).toEqual(['a']);
    expect(first.remainder).toBe('\x1b[<65;');

    const second = parseInputChunk(`${first.remainder}10;4M`);
    expect(second.remainder).toBe('');
    expect(second.events[0]?.key).toBe('wheel-down');
  });

  it('evita que eventos de mouse se interpreten como texto', () => {
    const ev = KeyboardListener.parseKey('\x1b[<65;5;5M');
    expect(ev.key).toBe('wheel-down');
    expect(ev.mouse?.type).toBe('wheel-down');
    expect(ev.key.length).toBeGreaterThan(1);
  });

  it('controla teclas de desplazamiento de lector', () => {
    expect(KeyboardListener.parseKey('\x1b[5~').key).toBe('pageup');
    expect(KeyboardListener.parseKey('\x1b[6~').key).toBe('pagedown');
    expect(KeyboardListener.parseKey('\x1b[H').key).toBe('home');
    expect(KeyboardListener.parseKey('\x1b[F').key).toBe('end');
  });

  it('activa/desactiva SGR mouse mode de forma reversible y respeta opt-out', () => {
    expect(MOUSE_ENABLE_SEQ).toContain('?1006h');
    expect(MOUSE_DISABLE_SEQ).toContain('?1006l');
    expect(supportsMouseTracking({ TERM: 'xterm-256color' })).toBe(true);
    expect(supportsMouseTracking({ TERM: 'dumb' })).toBe(false);
    expect(supportsMouseTracking({ WATTPAD_MOUSE: '0' })).toBe(false);
  });
});
