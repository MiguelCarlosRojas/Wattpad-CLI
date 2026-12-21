import { TerminalAdapter } from '../../platform/terminal/terminal-adapter';
import { KeyboardListener } from '../../platform/terminal/keyboard/keyboard-listener';

export class LifecycleManager {
  public static setup(onExit: () => void): void {
    let exiting = false;
    const restoreTerminal = () => {
      try { KeyboardListener.stop(); } catch {}
      try { TerminalAdapter.removeResizeListener(); } catch {}
      try { TerminalAdapter.exitAltBuffer(); } catch {}
    };

    const cleanup = () => {
      if (exiting) return;
      exiting = true;
      restoreTerminal();
      onExit();
      process.exit(0);
    };

    process.on('SIGINT', cleanup);
    process.on('SIGTERM', cleanup);
    process.on('exit', () => {
      restoreTerminal();
    });

    process.on('uncaughtException', (err) => {
      if (exiting) return;
      exiting = true;
      restoreTerminal();
      console.error('\x1b[31m[Error no controlado de Wattpad CLI]:\x1b[0m', err.message);
      process.exit(1);
    });
  }
}
