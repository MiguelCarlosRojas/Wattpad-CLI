import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileManager } from '../filesystem/file-manager';
import { env } from '../../shared/config/env.config';
import { APP_CONSTANTS } from '../../shared/constants/app.constants';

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
  error?: string;
}

interface CachedCheck {
  checkedAt: string;
  channel: 'stable' | 'beta';
  result: UpdateCheckResult;
}

const MAX_RELEASE_BYTES = 100 * 1024 * 1024;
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

async function fetchWithTimeout(fetcher: typeof fetch, url: string, init?: RequestInit): Promise<Response> {
  return fetcher(url, { ...init, signal: init?.signal || AbortSignal.timeout(15_000) });
}

function updateStatePath(): string {
  return path.join(FileManager.getConfigDir(), 'update-state.json');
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

export class UpdateService {
  public static async checkForUpdate(options: { force?: boolean; fetcher?: typeof fetch; cacheFilePath?: string } = {}): Promise<UpdateCheckResult> {
    const installedVersion = APP_CONSTANTS.VERSION;
    if (!env.UPDATE_CHECK_ENABLED) {
      return { success: true, enabled: false, updateAvailable: false, installedVersion };
    }
    const fetcher = options.fetcher || fetch;
    const statePath = options.cacheFilePath || updateStatePath();
    const state = FileManager.readJson<CachedCheck>(statePath);
    const now = Date.now();
    const interval = env.UPDATE_CHECK_INTERVAL_HOURS * 60 * 60 * 1000;
    const cachedAt = state?.checkedAt ? Date.parse(state.checkedAt) : Number.NaN;
    if (
      !options.force && state && state.channel === env.UPDATE_CHANNEL &&
      state.result?.installedVersion === installedVersion &&
      Number.isFinite(cachedAt) && now - cachedAt < interval
    ) return state.result;

    const url = `${env.GITHUB_API_BASE_URL}/repos/${env.GITHUB_REPOSITORY}/releases?per_page=100`;
    try {
      const response = await fetchWithTimeout(fetcher, url, { headers: GITHUB_HEADERS });
      if (!response.ok) throw new Error(`GitHub respondió HTTP ${response.status}.`);
      const release = selectLatestRelease(await response.json(), env.UPDATE_CHANNEL);
      if (!release) throw new Error(`No hay Releases ${env.UPDATE_CHANNEL} válidas en GitHub.`);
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
      };
      FileManager.ensureStructure();
      FileManager.writeJson(statePath, { checkedAt, channel: env.UPDATE_CHANNEL, result } satisfies CachedCheck);
      return result;
    } catch (error) {
      return {
        success: false,
        enabled: true,
        updateAvailable: false,
        installedVersion,
        error: error instanceof Error ? error.message : 'No se pudo consultar GitHub.',
      };
    }
  }

  public static async installRelease(release: UpdateRelease, options: { fetcher?: typeof fetch; appDirectory?: string; dataDirectory?: string } = {}): Promise<{ success: boolean; version?: string; error?: string }> {
    const requestedVersion = parseVersion(release.tag_name);
    if (!requestedVersion || compareVersions(release.tag_name, APP_CONSTANTS.VERSION) <= 0) {
      return { success: false, error: 'La Release no es posterior a la versión instalada.' };
    }
    const filename = `wattpad-cli-v${release.tag_name.replace(/^v/i, '')}.zip`;
    const archiveAsset = release.assets.find((asset) => asset.name === filename);
    const checksumAsset = release.assets.find((asset) => asset.name === 'SHA256SUMS.txt');
    if (!archiveAsset || !checksumAsset) return { success: false, error: 'La Release no contiene el ZIP y SHA256SUMS.txt requeridos.' };

    const fetcher = options.fetcher || fetch;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattpad-cli-update-'));
    const zipPath = path.join(tempDir, filename);
    const dataRoot = path.resolve(options.dataDirectory || FileManager.getRoot());
    const installedApp = options.appDirectory ? path.resolve(options.appDirectory) : appDirectoryFromModule();
    const expectedApp = path.resolve(dataRoot, 'app');
    if (!options.appDirectory && installedApp.toLowerCase() !== expectedApp.toLowerCase()) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      return { success: false, error: 'La autoactualización solo se ejecuta desde la instalación en ~/.wattpad/app.' };
    }
    const stageDir = path.join(dataRoot, `app-staging-${process.pid}-${Date.now()}`);
    const backupDir = path.join(dataRoot, `app-backup-${process.pid}-${Date.now()}`);
    let backedUp = false;

    try {
      const [checksumResponse, archiveResponse] = await Promise.all([
        fetchWithTimeout(fetcher, checksumAsset.browser_download_url, { headers: { 'User-Agent': 'Wattpad-CLI-Updater' } }),
        fetchWithTimeout(fetcher, archiveAsset.browser_download_url, { headers: { 'User-Agent': 'Wattpad-CLI-Updater' } }),
      ]);
      if (!checksumResponse.ok || !archiveResponse.ok) throw new Error(`No se pudieron descargar los activos de la Release (HTTP ${!checksumResponse.ok ? checksumResponse.status : archiveResponse.status}).`);
      const checksumText = await checksumResponse.text();
      const expectedHash = expectedZipHash(checksumText, filename);
      if (!expectedHash) throw new Error('SHA256SUMS.txt no contiene el hash esperado para el paquete.');
      const archiveBuffer = Buffer.from(await archiveResponse.arrayBuffer());
      if (archiveBuffer.byteLength === 0 || archiveBuffer.byteLength > MAX_RELEASE_BYTES) throw new Error('El tamaño del ZIP de actualización no es válido.');
      const actualHash = crypto.createHash('sha256').update(archiveBuffer).digest('hex');
      if (actualHash !== expectedHash) throw new Error('La verificación SHA-256 del paquete falló.');
      fs.writeFileSync(zipPath, archiveBuffer, { flag: 'wx' });

      FileManager.ensureStructure();
      fs.mkdirSync(stageDir, { recursive: false });
      await extractArchive(zipPath, stageDir, tempDir);
      const stagedPackage = FileManager.readJson<{ name?: string; version?: string }>(path.join(stageDir, 'package.json'));
      if (stagedPackage?.name !== '@wattpad/cli' || stagedPackage.version !== release.tag_name.replace(/^v/i, '')) {
        throw new Error('El ZIP no corresponde a la versión y paquete anunciados por la Release.');
      }
      if (!fs.existsSync(path.join(stageDir, 'src', 'index.ts')) || !fs.existsSync(path.join(stageDir, 'bun.lock'))) {
        throw new Error('El ZIP está incompleto: faltan el entrypoint o bun.lock.');
      }

      const dependencyInstall = await runProcess('bun', ['install', '--production', '--frozen-lockfile'], stageDir);
      if (dependencyInstall.code !== 0) throw new Error(dependencyInstall.stderr.trim() || 'Falló la instalación de dependencias de producción.');
      const smoke = await runProcess('bun', ['--no-env-file', 'run', 'src/index.ts', '--version'], stageDir);
      if (smoke.code !== 0 || !smoke.stdout.includes(`v${stagedPackage.version}`)) {
        throw new Error('La aplicación extraída no superó la comprobación de versión.');
      }

      if (!fs.existsSync(installedApp)) throw new Error('No se encontró la carpeta app instalada; no se reemplazó ningún archivo.');
      fs.renameSync(installedApp, backupDir);
      backedUp = true;
      try {
        fs.renameSync(stageDir, installedApp);
        const installedPackage = FileManager.readJson<{ version?: string }>(path.join(installedApp, 'package.json'));
        if (installedPackage?.version !== stagedPackage.version) throw new Error('La comprobación posterior a la actualización falló.');
      } catch (error) {
        if (fs.existsSync(installedApp)) fs.rmSync(installedApp, { recursive: true, force: true });
        fs.renameSync(backupDir, installedApp);
        backedUp = false;
        throw error;
      }
      fs.rmSync(backupDir, { recursive: true, force: true });
      backedUp = false;
      return { success: true, version: stagedPackage.version };
    } catch (error) {
      if (backedUp && fs.existsSync(backupDir) && !fs.existsSync(installedApp)) fs.renameSync(backupDir, installedApp);
      return { success: false, error: error instanceof Error ? error.message : 'Falló la instalación de la actualización.' };
    } finally {
      try { if (fs.existsSync(stageDir)) fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
      try { if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
    }
  }
}

export async function runUpdateCommand(args: string[] = process.argv.slice(2)): Promise<void> {
  console.log(`\n  Actualizaciones de ${APP_CONSTANTS.NAME}\n`);
  console.log(`  Versión instalada: v${APP_CONSTANTS.VERSION}`);
  const checked = await UpdateService.checkForUpdate({ force: true });
  if (!checked.success) {
    console.log(`  No se pudo comprobar GitHub: ${checked.error || 'Error de red.'}`);
    console.log('  La aplicación instalada no se modificó.\n');
    return;
  }
  if (!checked.release || !checked.latestVersion) {
    console.log('  No hay una Release válida disponible en el canal seleccionado.\n');
    return;
  }
  console.log(`  Última versión ${env.UPDATE_CHANNEL}: v${checked.latestVersion}\n`);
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
  const installed = await UpdateService.installRelease(checked.release);
  if (!installed.success) {
    console.error(`  No se instaló la actualización: ${installed.error || 'Error desconocido.'}\n`);
    return;
  }
  console.log(`  Wattpad CLI v${installed.version} quedó instalada correctamente.`);
  console.log('  Cierra esta instancia y vuelve a ejecutar wattpad para iniciar la nueva versión.\n');
}
