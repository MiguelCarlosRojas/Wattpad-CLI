import { KeyPressEvent, MouseEvent } from '../../../shared/types/navigation.types';

/**
 * Decodifica una secuencia de mouse SGR (`\x1b[<btn;col;row[Mm]`).
 */
export function parseSgrMouse(seq: string): MouseEvent | null {
  const match = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/.exec(seq);
  if (!match) return null;
  const button = Number(match[1]);
  const column = Number(match[2]);
  const row = Number(match[3]);
  const action = match[4];

  // Los bits 64 y 65 indican desplazamiento de rueda (incluyendo con modificadores Ctrl/Shift/Alt).
  if ((button & 64) === 64) {
    const isDown = (button & 1) === 1;
    return { type: isDown ? 'wheel-down' : 'wheel-up', button, column, row };
  }
  return {
    type: action === 'm' ? 'release' : 'press',
    button,
    column,
    row,
  };
}

/**
 * Decodifica una secuencia de mouse legacy X10/VT200 (`\x1b[Mbxy`).
 */
function parseLegacyMouse(seq: string): MouseEvent | null {
  if (seq.length !== 6 || !seq.startsWith('\x1b[M')) return null;
  const button = seq.charCodeAt(3) - 32;
  const column = seq.charCodeAt(4) - 32;
  const row = seq.charCodeAt(5) - 32;
  if ((button & 64) === 64) {
    const isDown = (button & 1) === 1;
    return { type: isDown ? 'wheel-down' : 'wheel-up', button, column, row };
  }
  return { type: (button & 3) === 3 ? 'release' : 'press', button, column, row };
}

function mouseToKeyEvent(mouse: MouseEvent, raw: string): KeyPressEvent {
  return {
    key: mouse.type === 'wheel-up'
      ? 'wheel-up'
      : mouse.type === 'wheel-down'
        ? 'wheel-down'
        : `mouse-${mouse.type}`,
    ctrl: (mouse.button & 16) === 16,
    shift: (mouse.button & 4) === 4,
    alt: (mouse.button & 8) === 8,
    raw,
    mouse,
  };
}

/**
 * Divide un bloque bruto de stdin en eventos individuales de teclado y mouse.
 * Devuelve los eventos completos y cualquier prefijo de secuencia ANSI que haya
 * quedado partido al final del chunk.
 */
export function parseInputChunk(input: string): { events: KeyPressEvent[]; remainder: string } {
  const events: KeyPressEvent[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i]!;

    if (ch === '\x1b') {
      const rest = input.slice(i);

      // Escape solo al final: devolver como evento o esperar si podría ser prefijo.
      if (rest.length === 1) {
        events.push(KeyboardListener.parseKey('\x1b'));
        i += 1;
        continue;
      }

      // SGR Mouse: \x1b[<btn;col;rowM o m
      if (rest.startsWith('\x1b[<')) {
        const match = /^\x1b\[<\d+;\d+;\d+[Mm]/.exec(rest);
        if (match) {
          const parsed = parseSgrMouse(match[0]);
          if (parsed) events.push(mouseToKeyEvent(parsed, match[0]));
          i += match[0].length;
          continue;
        }
        // Secuencia incompleta esperando el siguiente chunk
        if (/^\x1b\[<[\d;]*$/.test(rest)) {
          return { events, remainder: rest };
        }
      }

      // Legacy Mouse X10: \x1b[M + 3 bytes
      if (rest.startsWith('\x1b[M')) {
        if (rest.length < 6) {
          return { events, remainder: rest };
        }
        const raw = rest.slice(0, 6);
        const parsed = parseLegacyMouse(raw);
        if (parsed) events.push(mouseToKeyEvent(parsed, raw));
        i += 6;
        continue;
      }

      // Respuestas CSI/SS3/OSC completas (evita filtrar respuestas DA1/XTSMGRAPHICS como texto)
      if (rest.startsWith('\x1b[')) {
        const csi = /^\x1b\[[0-?]*[ -/]*[@-~]/.exec(rest);
        if (csi) {
          events.push(KeyboardListener.parseKey(csi[0]));
          i += csi[0].length;
          continue;
        }
        if (/^\x1b\[[0-?]*[ -/]*$/.test(rest)) {
          return { events, remainder: rest };
        }
      }

      if (rest.startsWith('\x1bO')) {
        if (rest.length >= 3) {
          const seq = rest.slice(0, 3);
          events.push(KeyboardListener.parseKey(seq));
          i += 3;
          continue;
        }
        return { events, remainder: rest };
      }

      // OSC / APC / DCS que pudiera llegar rezagado tras la sonda gráfica
      if (rest.startsWith('\x1b]') || rest.startsWith('\x1b_') || rest.startsWith('\x1bP')) {
        const end = /^\x1b[\]_P][\s\S]*?(?:\x07|\x1b\\)/.exec(rest);
        if (end) {
          i += end[0].length;
          continue;
        }
        return { events, remainder: rest };
      }

      // Alt + carácter simple o escape seguido de otra tecla
      events.push(KeyboardListener.parseKey('\x1b'));
      i += 1;
      continue;
    }

    // \r\n junto se trata como un único Enter
    if (ch === '\r' && input[i + 1] === '\n') {
      events.push(KeyboardListener.parseKey('\r\n'));
      i += 2;
      continue;
    }

    // Respetar pares sustitutos UTF-16 (emojis / símbolos astrales)
    const cp = input.codePointAt(i);
    const step = cp !== undefined && cp > 0xffff ? 2 : 1;
    const token = input.slice(i, i + step);
    events.push(KeyboardListener.parseKey(token));
    i += step;
  }

  return { events, remainder: '' };
}

export class KeyboardListener {
  private static activeHandler: ((event: KeyPressEvent) => void) | null = null;
  private static isRaw: boolean = false;
  private static pendingRemainder: string = '';

  public static start(handler: (event: KeyPressEvent) => void): void {
    this.activeHandler = handler;

    if (!process.stdin.isTTY) return;

    if (!this.isRaw) {
      this.pendingRemainder = '';
      process.stdin.setRawMode(true);
      process.stdin.resume();
      process.stdin.setEncoding('utf8');
      this.isRaw = true;

      process.stdin.on('data', this.handleData);
    }
  }

  public static stop(): void {
    this.activeHandler = null;
    this.pendingRemainder = '';
    if (this.isRaw && process.stdin.isTTY) {
      process.stdin.removeListener('data', this.handleData);
      try {
        process.stdin.setRawMode(false);
        process.stdin.pause();
      } catch {}
      this.isRaw = false;
    }
  }

  private static handleData = (chunk: string | Buffer): void => {
    const str = this.pendingRemainder + chunk.toString();
    const { events, remainder } = parseInputChunk(str);
    this.pendingRemainder = remainder;

    if (!KeyboardListener.activeHandler) return;
    for (const event of events) {
      // Ignorar clics/movimientos de mouse que no sean rueda para no filtrar ruido a las vistas.
      if (event.mouse && event.mouse.type !== 'wheel-up' && event.mouse.type !== 'wheel-down') {
        continue;
      }
      KeyboardListener.activeHandler(event);
    }
  };

  public static parseKey(s: string): KeyPressEvent {
    // Mouse SGR directo (compatibilidad con llamadas directas en pruebas)
    if (s.startsWith('\x1b[<')) {
      const mouse = parseSgrMouse(s);
      if (mouse) return mouseToKeyEvent(mouse, s);
    }
    // Ctrl + C
    if (s === '\x03') {
      return { key: 'c', ctrl: true, shift: false, alt: false, raw: s };
    }
    // Ctrl + P
    if (s === '\x10') {
      return { key: 'p', ctrl: true, shift: false, alt: false, raw: s };
    }
    // Ctrl + R
    if (s === '\x12') {
      return { key: 'r', ctrl: true, shift: false, alt: false, raw: s };
    }
    // Ctrl + F
    if (s === '\x06') {
      return { key: 'f', ctrl: true, shift: false, alt: false, raw: s };
    }
    // Enter
    if (s === '\r' || s === '\n' || s === '\r\n') {
      return { key: 'enter', ctrl: false, shift: false, alt: false, raw: s };
    }
    // Tab
    if (s === '\t') {
      return { key: 'tab', ctrl: false, shift: false, alt: false, raw: s };
    }
    // Shift + Tab
    if (s === '\x1b[Z') {
      return { key: 'tab', ctrl: false, shift: true, alt: false, raw: s };
    }
    // Escape
    if (s === '\x1b') {
      return { key: 'escape', ctrl: false, shift: false, alt: false, raw: s };
    }
    // Backspace
    if (s === '\x08' || s === '\x7f' || s === '\b') {
      return { key: 'backspace', ctrl: false, shift: false, alt: false, raw: s };
    }
    // Flecha Arriba
    if (s === '\x1b[A' || s === '\x1bOA') {
      return { key: 'up', ctrl: false, shift: false, alt: false, raw: s };
    }
    // Flecha Abajo
    if (s === '\x1b[B' || s === '\x1bOB') {
      return { key: 'down', ctrl: false, shift: false, alt: false, raw: s };
    }
    // Flecha Derecha
    if (s === '\x1b[C' || s === '\x1bOC') {
      return { key: 'right', ctrl: false, shift: false, alt: false, raw: s };
    }
    // Flecha Izquierda
    if (s === '\x1b[D' || s === '\x1bOD') {
      return { key: 'left', ctrl: false, shift: false, alt: false, raw: s };
    }
    // Page Up / Page Down / Home / End
    if (s === '\x1b[5~') {
      return { key: 'pageup', ctrl: false, shift: false, alt: false, raw: s };
    }
    if (s === '\x1b[6~') {
      return { key: 'pagedown', ctrl: false, shift: false, alt: false, raw: s };
    }
    if (s === '\x1b[H' || s === '\x1bOH' || s === '\x1b[1~') {
      return { key: 'home', ctrl: false, shift: false, alt: false, raw: s };
    }
    if (s === '\x1b[F' || s === '\x1bOF' || s === '\x1b[4~') {
      return { key: 'end', ctrl: false, shift: false, alt: false, raw: s };
    }

    return {
      key: s,
      ctrl: false,
      shift: false,
      alt: false,
      raw: s,
    };
  }
}
