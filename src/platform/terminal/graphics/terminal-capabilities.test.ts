import { describe, expect, it } from 'bun:test';
import { detectTerminalGraphics, GraphicsEnvironment } from './terminal-capabilities';

const baseEnv: GraphicsEnvironment = { TERM: 'xterm-256color' };
const tty = { isTTY: true, canDecodePixels: true };

describe('detección de gráficos de terminal', () => {
  it('detecta Kitty por KITTY_WINDOW_ID', () => {
    const info = detectTerminalGraphics({ ...baseEnv, KITTY_WINDOW_ID: '1' }, tty);
    expect(info.protocol).toBe('kitty');
    expect(info.supportsInlineImages).toBe(true);
    expect(info.source).toBe('environment');
  });

  it('detecta iTerm2 por TERM_PROGRAM', () => {
    const info = detectTerminalGraphics({ ...baseEnv, TERM_PROGRAM: 'iTerm.app' }, tty);
    expect(info.protocol).toBe('iterm2');
    expect(info.supportsInlineImages).toBe(true);
  });

  it('detecta WezTerm como iTerm2 inline images', () => {
    const info = detectTerminalGraphics({ ...baseEnv, TERM_PROGRAM: 'WezTerm' }, tty);
    expect(info.protocol).toBe('iterm2');
  });

  it('acepta SIXEL cuando TERM lo anuncia', () => {
    const info = detectTerminalGraphics({ TERM: 'xterm-sixel' }, tty);
    expect(info.protocol).toBe('sixel');
  });

  it('usa SIXEL en Windows Terminal 1.22 o posterior', () => {
    const info = detectTerminalGraphics({
      ...baseEnv,
      WT_SESSION: 'guid',
      TERM_PROGRAM: 'Windows_Terminal',
      TERM_PROGRAM_VERSION: '1.22.2362.0',
    }, tty);
    expect(info.protocol).toBe('sixel');
    expect(info.isWindowsTerminal).toBe(true);
  });

  it('no emite SIXEL en Windows Terminal sin versión confirmada', () => {
    const info = detectTerminalGraphics({
      ...baseEnv,
      WT_SESSION: 'guid',
      TERM_PROGRAM: 'Windows_Terminal',
    }, tty);
    expect(info.protocol).toBe('unicode');
    expect(info.reason).toContain('WATTPAD_IMAGE_PROTOCOL=sixel');
  });

  it('no envía secuencias gráficas si la salida no es TTY', () => {
    const info = detectTerminalGraphics({ ...baseEnv, KITTY_WINDOW_ID: '1' }, { isTTY: false, canDecodePixels: true });
    expect(info.protocol).toBe('none');
    expect(info.supportsInlineImages).toBe(false);
  });

  it('respeta WATTPAD_IMAGE_PROTOCOL=sixel', () => {
    const info = detectTerminalGraphics({ ...baseEnv, WATTPAD_IMAGE_PROTOCOL: 'sixel' }, tty);
    expect(info.protocol).toBe('sixel');
    expect(info.source).toBe('override');
  });

  it('respeta WATTPAD_IMAGE_PROTOCOL=off', () => {
    const info = detectTerminalGraphics({ ...baseEnv, WATTPAD_IMAGE_PROTOCOL: 'off' }, tty);
    expect(info.protocol).toBe('none');
  });

  it('degrada a none si el runtime no puede decodificar píxeles', () => {
    const info = detectTerminalGraphics({ ...baseEnv, KITTY_WINDOW_ID: '1' }, { isTTY: true, canDecodePixels: false });
    expect(info.protocol).toBe('none');
    expect(info.supportsInlineImages).toBe(false);
  });

  it('usa Unicode como fallback en un terminal interactivo sin protocolo', () => {
    const info = detectTerminalGraphics({ TERM: 'xterm-256color', TERM_PROGRAM: 'vscode' }, tty);
    expect(info.protocol).toBe('unicode');
    expect(info.canRenderUnicode).toBe(true);
  });
});
