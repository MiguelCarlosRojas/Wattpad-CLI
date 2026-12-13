import { describe, expect, it } from 'bun:test';
import { detectTerminalName, detectTruecolor, parseGraphicsProbeResponse, runImagePipelineSelfTest } from './terminal-diagnostics';

describe('diagnóstico de terminal', () => {
  it('identifica Windows Terminal por WT_SESSION', () => {
    expect(detectTerminalName({ WT_SESSION: 'guid' })).toBe('Windows Terminal');
  });

  it('identifica Kitty, WezTerm, Ghostty y VS Code', () => {
    expect(detectTerminalName({ KITTY_WINDOW_ID: '1' })).toBe('Kitty');
    expect(detectTerminalName({ WEZTERM_PANE: '2' })).toBe('WezTerm');
    expect(detectTerminalName({ GHOSTTY_RESOURCES_DIR: '/x' })).toBe('Ghostty');
    expect(detectTerminalName({ TERM_PROGRAM: 'vscode' })).toBe('Visual Studio Code');
  });

  it('no inventa color de 24 bits sin declaración', () => {
    expect(detectTruecolor({}).value).toBeNull();
    expect(detectTruecolor({ COLORTERM: 'truecolor' }).value).toBe(true);
  });

  it('la canalización real de imágenes codifica todos los formatos', () => {
    const encoders = runImagePipelineSelfTest();
    expect(encoders.sixel).toBe(true);
    expect(encoders.kitty).toBe(true);
    expect(encoders.iterm2).toBe(true);
    expect(encoders.unicode).toBe(true);
  });

  it('interpreta DA1 con el parámetro 4 como SIXEL confirmado', () => {
    const probe = parseGraphicsProbeResponse('\x1b[?61;4;6;7;14;21;22;23;24;28;32;42;52c');
    expect(probe.sixel).toBe('supported');
    expect(probe.detail).toContain('DA1');
    expect(probe.deviceAttributes).toContain('61;4;');
  });

  it('interpreta XTSMGRAPHICS como confirmación de SIXEL', () => {
    const probe = parseGraphicsProbeResponse('\x1b[?1;0;256S');
    expect(probe.sixel).toBe('supported');
  });

  it('no asume SIXEL ni Kitty cuando no hay respuesta', () => {
    const probe = parseGraphicsProbeResponse('');
    expect(probe.sixel).toBe('no-response');
    expect(probe.kitty).toBe('no-response');
  });

  it('reconoce la respuesta OK de Kitty', () => {
    expect(parseGraphicsProbeResponse('\x1b_Gi=31;OK\x1b\\').kitty).toBe('supported');
  });
});
