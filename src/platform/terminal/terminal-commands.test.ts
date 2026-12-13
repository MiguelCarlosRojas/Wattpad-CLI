import { describe, expect, it } from 'bun:test';
import { recommendProtocol } from './terminal-commands';
import { windowsTerminalFragmentPath } from './terminal-config';
import { TerminalReport } from './diagnostics/terminal-diagnostics';

function report(overrides: Partial<TerminalReport> = {}): TerminalReport {
  return {
    terminalName: 'Windows Terminal',
    platform: 'win32 x64',
    isTTY: true,
    columns: 120,
    rows: 40,
    utf8: { value: true, source: 'locale', detail: '' },
    truecolor: { value: true, source: 'COLORTERM' },
    graphics: {
      protocol: 'sixel',
      source: 'environment',
      term: 'xterm-256color',
      termProgram: 'Windows_Terminal',
      isWindowsTerminal: true,
      canDecodePixels: true,
      supportsInlineImages: true,
      canRenderUnicode: true,
      reason: 'Windows Terminal 1.25',
    },
    decoder: true,
    encoders: { sixel: true, kitty: true, iterm2: true, unicode: true },
    windowsTerminal: { detected: true, installed: true, version: '1.25.3131.0', source: 'AppX' },
    probe: { sixel: 'no-response', kitty: 'skipped', deviceAttributes: null, detail: '' },
    cache: { entries: 0, bytes: 0, root: 'x', readable: true },
    ...overrides,
  };
}

describe('recomendación de protocolo', () => {
  it('prefiere SIXEL cuando la sonda lo confirma', () => {
    const result = recommendProtocol(report({ probe: { sixel: 'supported', kitty: 'skipped', deviceAttributes: null, detail: '' } }));
    expect(result.protocol).toBe('sixel');
  });

  it('degrada a Unicode si la sonda niega SIXEL', () => {
    const result = recommendProtocol(report({ probe: { sixel: 'unsupported', kitty: 'skipped', deviceAttributes: null, detail: '' } }));
    expect(result.protocol).toBe('unicode');
  });

  it('no recomienda imágenes cuando no hay TTY', () => {
    expect(recommendProtocol(report({ isTTY: false })).protocol).toBe('off');
  });

  it('no recomienda imágenes sin decodificador', () => {
    expect(recommendProtocol(report({ decoder: false })).protocol).toBe('off');
  });
});

describe('configuración de terminal', () => {
  it('el fragmento vive dentro de LOCALAPPDATA y es propio de Wattpad', () => {
    const previous = process.env.LOCALAPPDATA;
    process.env.LOCALAPPDATA = 'C:\\Users\\Test\\AppData\\Local';
    try {
      const target = windowsTerminalFragmentPath();
      expect(target).toContain('WattpadCLI');
      expect(target).toContain('Fragments');
      expect(target).not.toContain('settings.json');
    } finally {
      if (previous === undefined) delete process.env.LOCALAPPDATA;
      else process.env.LOCALAPPDATA = previous;
    }
  });
});
