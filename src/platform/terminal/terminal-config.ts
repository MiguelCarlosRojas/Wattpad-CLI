import fs from 'node:fs';
import path from 'node:path';
import { FileManager } from '../../infrastructure/filesystem/file-manager';

/**
 * Configuración de terminal propia de Wattpad CLI.
 *
 * Vive únicamente en ~/.wattpad/config/terminal.json. Nunca se escribe en la
 * configuración personal de Windows Terminal ni se reemplazan sus archivos.
 */

export type StoredProtocol = 'auto' | 'sixel' | 'kitty' | 'iterm2' | 'unicode' | 'off';
export const STORED_PROTOCOLS: StoredProtocol[] = ['auto', 'sixel', 'kitty', 'iterm2', 'unicode', 'off'];

export interface TerminalPreferences {
  imageProtocol: StoredProtocol;
  updatedAt: string;
  /** Nota libre; no se interpreta. */
  note?: string;
}

export function terminalConfigPath(): string {
  return path.join(FileManager.getConfigDir(), 'terminal.json');
}

export function loadTerminalPreferences(): TerminalPreferences {
  const fallback: TerminalPreferences = { imageProtocol: 'auto', updatedAt: '' };
  try {
    const file = terminalConfigPath();
    if (!fs.existsSync(file)) return fallback;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<TerminalPreferences>;
    const protocol = STORED_PROTOCOLS.includes(parsed.imageProtocol as StoredProtocol)
      ? parsed.imageProtocol as StoredProtocol
      : 'auto';
    return { imageProtocol: protocol, updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '', note: parsed.note };
  } catch {
    return fallback;
  }
}

export function saveTerminalPreferences(preferences: TerminalPreferences): void {
  FileManager.ensureStructure();
  FileManager.writeJson(terminalConfigPath(), preferences);
}

export function resetTerminalPreferences(): { removed: boolean; path: string } {
  const file = terminalConfigPath();
  if (!fs.existsSync(file)) return { removed: false, path: file };
  fs.unlinkSync(file);
  return { removed: true, path: file };
}

/**
 * Aplica la preferencia guardada al entorno del proceso. Un valor explícito en
 * `WATTPAD_IMAGE_PROTOCOL` siempre gana; la configuración solo rellena el hueco.
 */
export function applyTerminalPreferences(environment: NodeJS.ProcessEnv = process.env): StoredProtocol {
  const explicit = (environment.WATTPAD_IMAGE_PROTOCOL || '').trim().toLowerCase();
  if (explicit) return 'auto';
  const stored = loadTerminalPreferences().imageProtocol;
  if (stored !== 'auto') {
    environment.WATTPAD_IMAGE_PROTOCOL = stored === 'off' ? 'off' : stored;
  }
  return stored;
}

/** Ruta del fragmento de Windows Terminal (mecanismo oficial y reversible). */
export function windowsTerminalFragmentPath(): string | null {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return null;
  return path.join(localAppData, 'Microsoft', 'Windows Terminal', 'Fragments', 'WattpadCLI', 'wattpad.json');
}

export interface FragmentResult {
  ok: boolean;
  path: string | null;
  message: string;
}

/**
 * Crea un perfil adicional mediante un fragmento JSON. Windows Terminal lo
 * carga sin tocar settings.json; borrar la carpeta revierte el cambio.
 */
export function writeWindowsTerminalFragment(): FragmentResult {
  const target = windowsTerminalFragmentPath();
  if (!target) return { ok: false, path: null, message: 'LOCALAPPDATA no está definido.' };
  if (process.platform !== 'win32') return { ok: false, path: target, message: 'Los fragmentos solo aplican a Windows Terminal.' };
  const appEntry = path.join(FileManager.getRoot(), 'app', 'src', 'index.ts');
  const fragment = {
    profiles: [
      {
        name: 'Wattpad CLI',
        commandline: `bun --no-env-file run "${appEntry}"`,
        startingDirectory: '%USERPROFILE%',
        hidden: false,
      },
    ],
  };
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${JSON.stringify(fragment, null, 2)}\r\n`, 'utf8');
    return { ok: true, path: target, message: 'Perfil "Wattpad CLI" añadido como fragmento reversible.' };
  } catch (error) {
    return { ok: false, path: target, message: error instanceof Error ? error.message : 'No se pudo escribir el fragmento.' };
  }
}

export function removeWindowsTerminalFragment(): FragmentResult {
  const target = windowsTerminalFragmentPath();
  if (!target) return { ok: false, path: null, message: 'LOCALAPPDATA no está definido.' };
  const dir = path.dirname(target);
  if (!fs.existsSync(dir)) return { ok: true, path: target, message: 'No había un fragmento de Wattpad CLI que eliminar.' };
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    return { ok: true, path: target, message: 'Fragmento de Wattpad CLI eliminado; el resto de Windows Terminal no se modificó.' };
  } catch (error) {
    return { ok: false, path: target, message: error instanceof Error ? error.message : 'No se pudo eliminar el fragmento.' };
  }
}
