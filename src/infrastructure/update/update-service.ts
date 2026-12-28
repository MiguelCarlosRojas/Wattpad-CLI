import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileManager } from '../filesystem/file-manager';
import { env } from '../../shared/config/env.config';
import { APP_CONSTANTS } from '../../shared/constants/app.constants';
import { LocalStore } from '../persistence/local-store';
import { metrics } from '../observability/metrics-service';

export interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
  size?: number;
}

export interface UpdateRelease {
  tag_name: string;
  name?: string;
  body?: string;
  html_url?: string;
  draft: boolean;
  prerelease: boolean;
  published_at?: string;
  assets: ReleaseAsset[];
}

export interface UpdateCheckResult {
  success: boolean;
  enabled: boolean;
  updateAvailable: boolean;
  installedVersion: string;
  latestVersion?: string;
  release?: UpdateRelease;
  checkedAt?: string;
  channel?: 'stable' | 'beta';
  error?: string;
}

export interface UpdateHistoryEntry {
  checkedAt: string;
  channel: 'stable' | 'beta';
  installedVersion: string;
  latestVersion?: string;
  updateAvailable: boolean;
  success: boolean;
  error?: string;
  releaseName?: string;
  releaseUrl?: string;
}

export type UpdateInstallStage =
  | 'preparing'
  | 'downloading-checksum'
  | 'downloading-package'
  | 'verifying-sha256'
  | 'extracting'
  | 'installing-dependencies'
  | 'verifying-package'
  | 'backing-up'
  | 'activating'
  | 'done'
  | 'error';

export interface UpdateProgress {
  stage: UpdateInstallStage;
  percent: number;
  message: string;
  bytesReceived?: number;
  totalBytes?: number;
}

interface CachedCheck {
  checkedAt: string;
  channel: 'stable' | 'beta';
  result: UpdateCheckResult;
}

interface UpdateHistoryFile {
  version: number;
  entries: UpdateHistoryEntry[];
}

const MAX_RELEASE_BYTES = 100 * 1024 * 1024;
const MAX_HISTORY_ENTRIES = 20;
const GITHUB_HEADERS = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'Wattpad-CLI-Updater',
  'X-GitHub-Api-Version': '2022-11-28',
};

export function parseVersion(input: string): ParsedVersion | null {
  const match = input.trim().replace(/^v/i, '').match(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  const prerelease = match[4]?.split('.') || [];
  if (prerelease.some((part) => /^0\d+$/.test(part))) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), prerelease };
}

export function compareVersions(leftInput: string, rightInput: string): number {
  const left = parseVersion(leftInput);
  const right = parseVersion(rightInput);
  if (!left || !right) throw new Error('Versión SemVer inválida.');
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1;
  }
  if (left.prerelease.length === 0 && right.prerelease.length === 0) return 0;
  if (left.prerelease.length === 0) return 1;
  if (right.prerelease.length === 0) return -1;
  const count = Math.max(left.prerelease.length, right.prerelease.length);
  for (let index = 0; index < count; index++) {
    const a = left.prerelease[index];
    const b = right.prerelease[index];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    if (a === b) continue;
    const aNumeric = /^\d+$/.test(a);
    const bNumeric = /^\d+$/.test(b);
    if (aNumeric && bNumeric) return Number(a) < Number(b) ? -1 : 1;
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
    return a < b ? -1 : 1;
  }
  return 0;
}

export function selectLatestRelease(releases: unknown, channel: 'stable' | 'beta'): UpdateRelease | null {
  if (!Array.isArray(releases)) return null;
  const candidates = releases.filter((item): item is UpdateRelease => {
    if (!item || typeof item !== 'object') return false;
    const release = item as Partial<UpdateRelease>;
    if (release.draft !== false || !Array.isArray(release.assets)) return false;
    const version = parseVersion(String(release.tag_name || ''));
    if (!version) return false;
    if (channel === 'stable' && (release.prerelease || version.prerelease.length > 0)) return false;
    return true;
  });
  candidates.sort((a, b) => compareVersions(b.tag_name, a.tag_name));
  return candidates[0] || null;
}

export function expectedZipHash(checksumText: string, filename: string): string | null {
  const escaped = filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const line = checksumText.split(/\r?\n/).find((entry) => {
    const match = entry.trim().match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    return match?.[2] === filename || match?.[2] === escaped;
  });
  return line?.trim().match(/^([a-fA-F0-9]{64})\s+/)?.[1].toLowerCase() || null;
}

function assertHttpsUrl(url: string, label: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${label} no es una URL válida.`);
  }
  if (parsed.protocol !== 'https:') throw new Error(`${label} debe usar HTTPS.`);
  return parsed;
}

async function fetchWithTimeout(fetcher: typeof fetch, url: string, init?: RequestInit): Promise<Response> {
  return fetcher(url, { ...init, signal: init?.signal || AbortSignal.timeout(15_000) });
}

function updateStatePath(): string {
  return path.join(FileManager.getConfigDir(), 'update-state.json');
}

export function updateHistoryPath(): string {
  return path.join(FileManager.getConfigDir(), 'update-history.json');
}

function appDirectoryFromModule(): string {
  return path.resolve(import.meta.dir, '../../..');
}

function safeSingleQuoted(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

async function runProcess(command: string, args: string[], cwd?: string): Promise<{ code: number; stdout: string; stderr: string }> {
  const child = Bun.spawn([command, ...args], { cwd, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { code, stdout, stderr };
}

async function extractArchive(zipPath: string, targetDir: string, tempDir: string): Promise<void> {
  if (process.platform === 'win32') {
    const scriptPath = path.join(tempDir, `extract-${process.pid}.ps1`);
    const script = [
      "Add-Type -AssemblyName System.IO.Compression.FileSystem",
      `$archive = [IO.Compression.ZipFile]::OpenRead(${safeSingleQuoted(zipPath)})`,
      `$target = [IO.Path]::GetFullPath(${safeSingleQuoted(targetDir)}).TrimEnd('\\') + '\\'`,
      'try {',
      '  foreach ($entry in $archive.Entries) {',
      "    $destination = [IO.Path]::GetFullPath([IO.Path]::Combine($target, $entry.FullName))",
      "    if (-not $destination.StartsWith($target, [StringComparison]::OrdinalIgnoreCase)) { throw 'ZIP entry escapes its target directory.' }",
      '  }',
      '  [IO.Compression.ZipFile]::ExtractToDirectory(' + safeSingleQuoted(zipPath) + ', ' + safeSingleQuoted(targetDir) + ')',
      '} finally { $archive.Dispose() }',
    ].join('\r\n');
    fs.writeFileSync(scriptPath, script, 'utf8');
    try {
      const result = await runProcess('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath]);
      if (result.code !== 0) throw new Error(result.stderr.trim() || 'No se pudo extraer el ZIP de actualización.');
    } finally {
      try { fs.unlinkSync(scriptPath); } catch {}
    }
    return;
  }
  const test = await runProcess('unzip', ['-tq', zipPath]);
  if (test.code !== 0) throw new Error('El ZIP de actualización está dañado.');
  const extracted = await runProcess('unzip', ['-q', zipPath, '-d', targetDir]);
  if (extracted.code !== 0) throw new Error(extracted.stderr.trim() || 'No se pudo extraer el ZIP de actualización.');
}

async function downloadWithProgress(
  fetcher: typeof fetch,
  url: string,
  options: { headers?: Record<string, string>; maxBytes?: number; onProgress?: (received: number, total?: number) => void },
): Promise<Buffer> {
  const response = await fetchWithTimeout(fetcher, url, { headers: options.headers });
  if (!response.ok) throw new Error(`No se pudo descargar el activo de la Release (HTTP ${response.status}).`);
  const maxBytes = options.maxBytes ?? MAX_RELEASE_BYTES;
  const declared = Number(response.headers.get('content-length'));
  const total = Number.isFinite(declared) && declared > 0 ? declared : undefined;
  if (total && total > maxBytes) throw new Error('El activo de la Release excede el tamaño máximo permitido.');
  if (!response.body) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) throw new Error('El activo de la Release excede el tamaño máximo permitido.');
    options.onProgress?.(buffer.byteLength, total);
    return buffer;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.length;
    if (received > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error('El activo de la Release excede el tamaño máximo permitido.');
    }
    chunks.push(value);
    options.onProgress?.(received, total);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

function readHistory(filePath = updateHistoryPath()): UpdateHistoryFile {
  try {
    const parsed = FileManager.readJson<Partial<UpdateHistoryFile>>(filePath);
    if (parsed && parsed.version === 1 && Array.isArray(parsed.entries)) {
      return { version: 1, entries: parsed.entries.filter(isHistoryEntry).slice(0, MAX_HISTORY_ENTRIES) };
    }
  } catch {}
  return { version: 1, entries: [] };
}

function isHistoryEntry(item: unknown): item is UpdateHistoryEntry {
  if (!item || typeof item !== 'object') return false;
  const entry = item as Partial<UpdateHistoryEntry>;
  return typeof entry.checkedAt === 'string' && (entry.channel === 'stable' || entry.channel === 'beta') && typeof entry.installedVersion === 'string';
}

function appendHistory(entry: UpdateHistoryEntry, filePath = updateHistoryPath()): void {
  try {
    FileManager.ensureStructure();
    const history = readHistory(filePath);
    history.entries.unshift(entry);
    history.entries = history.entries.slice(0, MAX_HISTORY_ENTRIES);
    FileManager.writeJson(filePath, history);
  } catch {
    // El historial es auxiliar: un fallo de E/S no debe romper la comprobación.
  }
}

function emitProgress(callback: ((progress: UpdateProgress) => void) | undefined, progress: UpdateProgress): void {
  if (!callback) return;
  try { callback(progress); } catch { /* una UI cerrada no debe romper la instalación */ }
}

export class UpdateService {
  /** Devuelve la última comprobación en caché sin hacer red, para pintar la UI al instante. */
  public static getCachedCheck(options: { cacheFilePath?: string } = {}): UpdateCheckResult | null {
    const state = FileManager.readJson<CachedCheck>(options.cacheFilePath || updateStatePath());
    if (!state || typeof state !== 'object' || !state.result) return null;
    return { ...state.result, checkedAt: state.result.checkedAt || state.checkedAt, channel: state.channel };
  }

  public static getHistory(options: { historyFilePath?: string } = {}): UpdateHistoryEntry[] {
    return readHistory(options.historyFilePath).entries;
  }

  public static getBackupRoot(): string {
    return path.resolve(FileManager.getRoot());
  }

  /** Copias de seguridad de la carpeta app conservadas tras actualizaciones. */
  public static listBackups(dataDirectory?: string): string[] {
    const root = path.resolve(dataDirectory || this.getBackupRoot());
    try {
      if (!fs.existsSync(root)) return [];
      return fs.readdirSync(root)
        .filter((name) => name.startsWith('app-backup-'))
        .map((name) => path.join(root, name))
        .filter((full) => {
          try { return fs.statSync(full).isDirectory(); } catch { return false; }
        })
        .sort()
        .reverse();
    } catch {
      return [];
    }
  }

  public static async checkForUpdate(options: {
    force?: boolean;
    fetcher?: typeof fetch;
    cacheFilePath?: string;
    historyFilePath?: string;
    channel?: 'stable' | 'beta';
    intervalHours?: number;
    appVersion?: string;
  } = {}): Promise<UpdateCheckResult> {
    const installedVersion = options.appVersion || APP_CONSTANTS.VERSION;
    const channel = options.channel || env.UPDATE_CHANNEL;
    if (!env.UPDATE_CHECK_ENABLED) {
      return { success: true, enabled: false, updateAvailable: false, installedVersion, channel };
    }
    const fetcher = options.fetcher || fetch;
    const statePath = options.cacheFilePath || updateStatePath();
    const state = FileManager.readJson<CachedCheck>(statePath);
    const now = Date.now();
    const interval = Math.max(0.01, options.intervalHours ?? env.UPDATE_CHECK_INTERVAL_HOURS) * 60 * 60 * 1000;
    const cachedAt = state?.checkedAt ? Date.parse(state.checkedAt) : Number.NaN;
    if (
      !options.force && state && state.channel === channel &&
      state.result?.installedVersion === installedVersion &&
      Number.isFinite(cachedAt) && now - cachedAt < interval
    ) return state.result;

    const url = `${env.GITHUB_API_BASE_URL}/repos/${env.GITHUB_REPOSITORY}/releases?per_page=100`;
    const startedPerf = performance.now();
    const startedAt = new Date().toISOString();
    try {
      assertHttpsUrl(url, 'La API de GitHub');
      const response = await fetchWithTimeout(fetcher, url, { headers: GITHUB_HEADERS });
      if (!response.ok) throw new Error(`GitHub respondió HTTP ${response.status}.`);
      const rawText = await response.text();
      const bytes = Buffer.byteLength(rawText, 'utf8');
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        throw new Error('GitHub devolvió una respuesta JSON no válida.');
      }
      const release = selectLatestRelease(parsed, channel);
      if (!release) throw new Error(`No hay Releases ${channel} válidas en GitHub.`);
      const comparison = compareVersions(release.tag_name, installedVersion);
      const checkedAt = new Date().toISOString();
      const result: UpdateCheckResult = {
        success: true,
        enabled: true,
        updateAvailable: comparison > 0,
        installedVersion,
        latestVersion: release.tag_name.replace(/^v/i, ''),
        release,
        checkedAt,
        channel,
      };
      FileManager.ensureStructure();
      FileManager.writeJson(statePath, { checkedAt, channel, result } satisfies CachedCheck);
      appendHistory({
        checkedAt,
        channel,
        installedVersion,
        latestVersion: result.latestVersion,
        updateAvailable: result.updateAvailable,
        success: true,
        releaseName: release.name,
        releaseUrl: release.html_url,
      }, options.historyFilePath);
      metrics.recordApi({
        operation: 'update-check',
        category: 'updates',
        method: 'GET',
        status: response.status,
        durationMs: performance.now() - startedPerf,
        startedAt,
        finishedAt: new Date().toISOString(),
        outcome: 'ok',
        bytes,
        attempts: 1,
        retries: 0,
      });
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'No se pudo consultar GitHub.';
      const checkedAt = new Date().toISOString();
      appendHistory({
        checkedAt,
        channel,
        installedVersion,
        updateAvailable: false,
        success: false,
        error: message,
      }, options.historyFilePath);
      metrics.recordApi({
        operation: 'update-check',
        category: 'updates',
        method: 'GET',
        durationMs: performance.now() - startedPerf,
        startedAt,
        finishedAt: new Date().toISOString(),
        outcome: /HTTP \d+/.test(message) ? 'http-error' : /JSON/.test(message) ? 'invalid-response' : 'network-error',
        bytes: 0,
        attempts: 1,
        retries: 0,
      });
      metrics.recordError({
        module: 'updater',
        operation: 'update-check',
        level: 'WARNING',
        message,
        errorType: 'update-check-failed',
      });
      return {
        success: false,
        enabled: true,
        updateAvailable: false,
        installedVersion,
        checkedAt,
        channel,
        error: message,
      };
    }
  }

  public static async installRelease(
    release: UpdateRelease,
    options: {
      fetcher?: typeof fetch;
      appDirectory?: string;
      dataDirectory?: string;
      onProgress?: (progress: UpdateProgress) => void;
    } = {},
  ): Promise<{ success: boolean; version?: string; error?: string; backupDir?: string }> {
    const progress = options.onProgress;
    emitProgress(progress, { stage: 'preparing', percent: 0, message: 'Preparando actualización verificada…' });
    const requestedVersion = parseVersion(release.tag_name);
    if (!requestedVersion || compareVersions(release.tag_name, APP_CONSTANTS.VERSION) <= 0) {
      const error = 'La Release no es posterior a la versión instalada.';
      emitProgress(progress, { stage: 'error', percent: 0, message: error });
      return { success: false, error };
    }
    const filename = `wattpad-cli-v${release.tag_name.replace(/^v/i, '')}.zip`;
    const archiveAsset = release.assets.find((asset) => asset.name === filename);
    const checksumAsset = release.assets.find((asset) => asset.name === 'SHA256SUMS.txt');
    if (!archiveAsset || !checksumAsset) {
      const error = 'La Release no contiene el ZIP y SHA256SUMS.txt requeridos.';
      emitProgress(progress, { stage: 'error', percent: 0, message: error });
      return { success: false, error };
    }

    const fetcher = options.fetcher || fetch;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattpad-cli-update-'));
    const zipPath = path.join(tempDir, filename);
    const dataRoot = path.resolve(options.dataDirectory || FileManager.getRoot());
    const installedApp = options.appDirectory ? path.resolve(options.appDirectory) : appDirectoryFromModule();
    const expectedApp = path.resolve(dataRoot, 'app');
    if (!options.appDirectory && installedApp.toLowerCase() !== expectedApp.toLowerCase()) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      const error = 'La autoactualización solo se ejecuta desde la instalación en ~/.wattpad/app.';
      emitProgress(progress, { stage: 'error', percent: 0, message: error });
      return { success: false, error };
    }
    const stageDir = path.join(dataRoot, `app-staging-${process.pid}-${Date.now()}`);
    const backupDir = path.join(dataRoot, `app-backup-${process.pid}-${Date.now()}`);
    let backedUp = false;

    try {
      assertHttpsUrl(archiveAsset.browser_download_url, 'El enlace del paquete');
      assertHttpsUrl(checksumAsset.browser_download_url, 'El enlace de SHA256SUMS.txt');

      emitProgress(progress, { stage: 'downloading-checksum', percent: 5, message: 'Descargando SHA256SUMS.txt…' });
      const checksumResponse = await fetchWithTimeout(fetcher, checksumAsset.browser_download_url, { headers: { 'User-Agent': 'Wattpad-CLI-Updater' } });
      if (!checksumResponse.ok) throw new Error(`No se pudo descargar SHA256SUMS.txt (HTTP ${checksumResponse.status}).`);
      const checksumText = await checksumResponse.text();
      const expectedHash = expectedZipHash(checksumText, filename);
      if (!expectedHash) throw new Error('SHA256SUMS.txt no contiene el hash esperado para el paquete.');

      emitProgress(progress, { stage: 'downloading-package', percent: 10, message: 'Descargando paquete de la Release…' });
      const archiveBuffer = await downloadWithProgress(fetcher, archiveAsset.browser_download_url, {
        headers: { 'User-Agent': 'Wattpad-CLI-Updater' },
        maxBytes: MAX_RELEASE_BYTES,
        onProgress: (received, total) => {
          const fraction = total ? received / total : 0;
          emitProgress(progress, {
            stage: 'downloading-package',
            percent: Math.min(45, 10 + Math.round(fraction * 35)),
            message: total
              ? `Descargando paquete… ${Math.round(fraction * 100)}%`
              : `Descargando paquete… ${Math.round(received / 1024)} KB`,
            bytesReceived: received,
            totalBytes: total,
          });
        },
      });
      if (archiveBuffer.byteLength === 0 || archiveBuffer.byteLength > MAX_RELEASE_BYTES) throw new Error('El tamaño del ZIP de actualización no es válido.');

      emitProgress(progress, { stage: 'verifying-sha256', percent: 50, message: 'Verificando SHA-256 del paquete…' });
      const actualHash = crypto.createHash('sha256').update(archiveBuffer).digest('hex');
      if (actualHash !== expectedHash) throw new Error('La verificación SHA-256 del paquete falló.');
      fs.writeFileSync(zipPath, archiveBuffer, { flag: 'wx' });

      FileManager.ensureStructure();
      fs.mkdirSync(stageDir, { recursive: false });
      emitProgress(progress, { stage: 'extracting', percent: 55, message: 'Extrayendo paquete en carpeta de staging segura…' });
      await extractArchive(zipPath, stageDir, tempDir);
      const stagedPackage = FileManager.readJson<{ name?: string; version?: string }>(path.join(stageDir, 'package.json'));
      if (stagedPackage?.name !== '@wattpad/cli' || stagedPackage.version !== release.tag_name.replace(/^v/i, '')) {
        throw new Error('El ZIP no corresponde a la versión y paquete anunciados por la Release.');
      }
      if (!fs.existsSync(path.join(stageDir, 'src', 'index.ts')) || !fs.existsSync(path.join(stageDir, 'bun.lock'))) {
        throw new Error('El ZIP está incompleto: faltan el entrypoint o bun.lock.');
      }

      emitProgress(progress, { stage: 'installing-dependencies', percent: 62, message: 'Instalando dependencias de producción en staging…' });
      const dependencyInstall = await runProcess('bun', ['install', '--production', '--frozen-lockfile'], stageDir);
      if (dependencyInstall.code !== 0) throw new Error(dependencyInstall.stderr.trim() || 'Falló la instalación de dependencias de producción.');

      emitProgress(progress, { stage: 'verifying-package', percent: 72, message: 'Verificando que el paquete extraído arranca…' });
      const smoke = await runProcess('bun', ['--no-env-file', 'run', 'src/index.ts', '--version'], stageDir);
      if (smoke.code !== 0 || !smoke.stdout.includes(`v${stagedPackage.version}`)) {
        throw new Error('La aplicación extraída no superó la comprobación de versión.');
      }

      if (!fs.existsSync(installedApp)) throw new Error('No se encontró la carpeta app instalada; no se reemplazó ningún archivo.');
      emitProgress(progress, { stage: 'backing-up', percent: 80, message: 'Creando copia de seguridad de la instalación actual…' });
      fs.renameSync(installedApp, backupDir);
      backedUp = true;
      try {
        emitProgress(progress, { stage: 'activating', percent: 90, message: 'Activando nueva versión (sin reiniciar automáticamente)…' });
        fs.renameSync(stageDir, installedApp);
        const installedPackage = FileManager.readJson<{ version?: string }>(path.join(installedApp, 'package.json'));
        if (installedPackage?.version !== stagedPackage.version) throw new Error('La comprobación posterior a la actualización falló.');
      } catch (error) {
        if (fs.existsSync(installedApp)) fs.rmSync(installedApp, { recursive: true, force: true });
        if (fs.existsSync(backupDir)) fs.renameSync(backupDir, installedApp);
        backedUp = false;
        throw error;
      }

      // La copia de seguridad se conserva para recuperación manual; solo se
      // podan copias antiguas manteniendo las dos más recientes.
      const backups = this.listBackups(dataRoot).filter((dir) => dir !== backupDir);
      for (const old of backups.slice(2)) {
        try { fs.rmSync(old, { recursive: true, force: true }); } catch {}
      }

      emitProgress(progress, { stage: 'done', percent: 100, message: `v${stagedPackage.version} instalada. Cierra y vuelve a abrir Wattpad CLI para usarla.` });
      return { success: true, version: stagedPackage.version, backupDir };
    } catch (error) {
      if (backedUp && fs.existsSync(backupDir) && !fs.existsSync(installedApp)) fs.renameSync(backupDir, installedApp);
      const message = error instanceof Error ? error.message : 'Falló la instalación de la actualización.';
      emitProgress(progress, { stage: 'error', percent: 0, message });
      try {
        metrics.recordError({
          module: 'updater',
          operation: 'install-release',
          level: 'ERROR',
          message,
          errorType: 'update-install-failed',
        });
      } catch {}
      return { success: false, error: message };
    } finally {
      try { if (fs.existsSync(stageDir)) fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
      try { if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
    }
  }

  /**
   * Restaura una copia conservada de la carpeta app sin tocar configuración,
   * sesión, caché, métricas ni manuscritos del usuario.
   */
  public static restoreBackup(
    backupDir: string,
    options: { appDirectory?: string; dataDirectory?: string } = {},
  ): { success: boolean; error?: string } {
    try {
      const source = path.resolve(backupDir);
      if (!fs.existsSync(source) || !fs.existsSync(path.join(source, 'package.json'))) {
        return { success: false, error: 'La copia de seguridad no contiene una instalación válida.' };
      }
      const dataRoot = path.resolve(options.dataDirectory || FileManager.getRoot());
      const target = options.appDirectory ? path.resolve(options.appDirectory) : path.resolve(dataRoot, 'app');
      const temporary = `${target}-rollback-${Date.now()}`;
      if (fs.existsSync(target)) fs.renameSync(target, temporary);
      try {
        fs.renameSync(source, target);
      } catch (error) {
        if (fs.existsSync(temporary) && !fs.existsSync(target)) fs.renameSync(temporary, target);
        throw error;
      }
      try { if (fs.existsSync(temporary)) fs.rmSync(temporary, { recursive: true, force: true }); } catch {}
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'No se pudo restaurar la copia de seguridad.' };
    }
  }

  public static restoreLatestBackup(options: { dataDirectory?: string; appDirectory?: string } = {}): { success: boolean; error?: string; backupDir?: string } {
    const backups = this.listBackups(options.dataDirectory);
    if (backups.length === 0) return { success: false, error: 'No hay copias de seguridad disponibles.' };
    const restored = this.restoreBackup(backups[0]!, options);
    return restored.success ? { success: true, backupDir: backups[0]! } : restored;
  }
}

export async function runUpdateCommand(args: string[] = process.argv.slice(2)): Promise<void> {
  console.log(`\n  Actualizaciones de ${APP_CONSTANTS.NAME}\n`);
  console.log(`  Versión instalada: v${APP_CONSTANTS.VERSION}`);
  const settings = LocalStore.loadSettings();
  const checked = await UpdateService.checkForUpdate({
    force: true,
    channel: settings.updateChannel,
    intervalHours: settings.updateCheckIntervalHours,
  });
  if (!checked.success) {
    console.log(`  No se pudo comprobar GitHub: ${checked.error || 'Error de red.'}`);
    console.log('  La aplicación instalada no se modificó.\n');
    return;
  }
  if (!checked.release || !checked.latestVersion) {
    console.log('  No hay una Release válida disponible en el canal seleccionado.\n');
    return;
  }
  console.log(`  Última versión ${settings.updateChannel}: v${checked.latestVersion}\n`);
  if (!checked.updateAvailable) {
    const comparison = compareVersions(checked.installedVersion, checked.release.tag_name);
    console.log(comparison === 0 ? '  Wattpad CLI ya está actualizada.\n' : '  La versión instalada es posterior a la última Release del canal.\n');
    return;
  }

  console.log('  Cambios disponibles:\n');
  const notes = checked.release.body?.trim();
  console.log(notes ? notes.split(/\r?\n/).map((line) => `  ${line}`).join('\n') : '  La Release no incluye notas de cambios.');
  console.log(`\n  Release: ${checked.release.html_url || `https://github.com/${env.GITHUB_REPOSITORY}/releases/tag/${checked.release.tag_name}`}`);
  if (args.includes('--check')) {
    console.log('\n  Comprobación completada; no se instaló la actualización.\n');
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.log('\n  Ejecuta este comando en una terminal interactiva para confirmar la instalación.\n');
    return;
  }

  const readline = await import('node:readline/promises');
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  let answer = '';
  try { answer = await prompt.question(`\n  ¿Descargar, verificar e instalar v${checked.latestVersion}? (s/N): `); }
  finally { prompt.close(); }
  if (!/^(s|si|sí|y|yes)$/i.test(answer.trim())) {
    console.log('  Actualización cancelada. No se modificaron los archivos.\n');
    return;
  }

  console.log('\n  Descargando y verificando SHA-256...');
  let lastStage = '';
  const installed = await UpdateService.installRelease(checked.release, {
    onProgress: (progress) => {
      if (progress.stage !== lastStage || progress.stage === 'downloading-package') {
        lastStage = progress.stage;
        console.log(`  [${progress.percent}%] ${progress.message}`);
      }
    },
  });
  if (!installed.success) {
    console.error(`  No se instaló la actualización: ${installed.error || 'Error desconocido.'}\n`);
    return;
  }
  console.log(`  Wattpad CLI v${installed.version} quedó instalada correctamente.`);
  if (installed.backupDir) console.log(`  Copia de seguridad conservada: ${installed.backupDir}`);
  console.log('  No se reinició la aplicación automáticamente. Cierra esta instancia y vuelve a ejecutar wattpad para iniciar la nueva versión.\n');
}
