import { afterEach, describe, expect, it } from 'bun:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  compareVersions,
  expectedZipHash,
  parseVersion,
  selectLatestRelease,
  UpdateRelease,
  UpdateService,
} from './update-service';
import { FileManager } from '../filesystem/file-manager';
import { UpdatesView } from '../../features/updates/views/updates-view';
import { stripAnsi, visibleLength } from '../../shared/utils/ansi';
import { APP_CONSTANTS } from '../../shared/constants/app.constants';

const currentParsed = parseVersion(APP_CONSTANTS.VERSION)!;
const NEXT_VERSION = `${currentParsed.major}.${currentParsed.minor}.${currentParsed.patch + 1}`;
const NEXT_TAG = `v${NEXT_VERSION}`;

const originalRoot = (FileManager as any).rootDir;
const tempDirs: string[] = [];

function makeTempDir(prefix = 'wattpad-update-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeRelease(overrides: Partial<UpdateRelease> = {}): UpdateRelease {
  const tag = overrides.tag_name || 'v0.0.8';
  const ver = tag.replace(/^v/i, '');
  return {
    tag_name: tag,
    name: `Wattpad CLI ${tag}`,
    body: '- Mejora real de prueba\n- Corrección verificada',
    html_url: `https://github.com/MiguelCarlosRojas/Wattpad-CLI/releases/tag/${tag}`,
    draft: false,
    prerelease: false,
    published_at: '2026-12-28T12:00:00Z',
    assets: [
      {
        name: `wattpad-cli-v${ver}.zip`,
        browser_download_url: `https://github.com/MiguelCarlosRojas/Wattpad-CLI/releases/download/${tag}/wattpad-cli-v${ver}.zip`,
        size: 12345,
      },
      {
        name: 'SHA256SUMS.txt',
        browser_download_url: `https://github.com/MiguelCarlosRojas/Wattpad-CLI/releases/download/${tag}/SHA256SUMS.txt`,
        size: 96,
      },
    ],
    ...overrides,
  };
}

afterEach(() => {
  (FileManager as any).rootDir = originalRoot;
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('comparación SemVer y selección de Releases', () => {
  it('parsea y compara versiones semánticas y pre-releases', () => {
    expect(parseVersion('v0.0.7')).toEqual({ major: 0, minor: 0, patch: 7, prerelease: [] });
    expect(parseVersion('v1.2.3-beta.1')?.prerelease).toEqual(['beta', '1']);
    expect(parseVersion('invalid')).toBeNull();
    expect(parseVersion('1.2.3-01')).toBeNull();

    expect(compareVersions('v0.0.7', 'v0.0.7')).toBe(0);
    expect(compareVersions('v0.0.10', 'v0.0.9')).toBe(1);
    expect(compareVersions('v0.0.8-beta.1', 'v0.0.8')).toBe(-1);
    expect(compareVersions('v0.0.8-beta.2', 'v0.0.8-beta.10')).toBe(-1);
    expect(() => compareVersions('bad', '0.0.7')).toThrow();
  });

  it('selecciona la última Release estable e ignora borradores y pre-releases', () => {
    const releases = [
      makeRelease({ tag_name: 'v0.0.7' }),
      makeRelease({ tag_name: 'v0.0.9', draft: true }),
      makeRelease({ tag_name: 'v0.0.8-beta.1', prerelease: true }),
      makeRelease({ tag_name: 'v0.0.8' }),
    ];
    expect(selectLatestRelease(releases, 'stable')?.tag_name).toBe('v0.0.8');
    expect(selectLatestRelease(releases, 'beta')?.tag_name).toBe('v0.0.8');

    const withHigherBeta = [
      ...releases,
      makeRelease({ tag_name: 'v0.1.0-beta.1', prerelease: true }),
    ];
    expect(selectLatestRelease(withHigherBeta, 'stable')?.tag_name).toBe('v0.0.8');
    expect(selectLatestRelease(withHigherBeta, 'beta')?.tag_name).toBe('v0.1.0-beta.1');
    expect(selectLatestRelease([], 'stable')).toBeNull();
  });

  it('extrae el SHA-256 esperado incluso con CRLF y asterisco', () => {
    const hash = 'a'.repeat(64);
    const text = `${hash} *wattpad-cli-v0.0.8.zip\r\n${'b'.repeat(64)}  other.zip\r\n`;
    expect(expectedZipHash(text, 'wattpad-cli-v0.0.8.zip')).toBe(hash);
    expect(expectedZipHash(text, 'missing.zip')).toBeNull();
  });
});

describe('UpdateService: comprobación, caché, historial y errores', () => {
  it('informa al día cuando la última estable coincide con la instalada y usa caché', async () => {
    const root = makeTempDir();
    (FileManager as any).rootDir = root;
    const cacheFilePath = path.join(root, 'config', 'update-state.json');
    const historyFilePath = path.join(root, 'config', 'update-history.json');
    let calls = 0;
    const fetcher = (async () => {
      calls += 1;
      return Response.json([makeRelease({ tag_name: 'v0.0.7', body: '- Notas reales v0.0.7' })]);
    }) as unknown as typeof fetch;

    const first = await UpdateService.checkForUpdate({
      force: true,
      appVersion: '0.0.7',
      channel: 'stable',
      cacheFilePath,
      historyFilePath,
      fetcher,
    });
    expect(first.success).toBe(true);
    expect(first.updateAvailable).toBe(false);
    expect(first.installedVersion).toBe('0.0.7');
    expect(first.latestVersion).toBe('0.0.7');
    expect(calls).toBe(1);

    const second = await UpdateService.checkForUpdate({
      force: false,
      appVersion: '0.0.7',
      channel: 'stable',
      intervalHours: 12,
      cacheFilePath,
      historyFilePath,
      fetcher,
    });
    expect(second.success).toBe(true);
    expect(calls).toBe(1);

    // Cambiar la versión instalada invalida la caché.
    const third = await UpdateService.checkForUpdate({
      force: false,
      appVersion: '0.0.6',
      channel: 'stable',
      intervalHours: 12,
      cacheFilePath,
      historyFilePath,
      fetcher,
    });
    expect(third.updateAvailable).toBe(true);
    expect(calls).toBe(2);

    const history = UpdateService.getHistory({ historyFilePath });
    expect(history.length).toBe(2);
    expect(history[0]?.updateAvailable).toBe(true);
    expect(history[1]?.updateAvailable).toBe(false);
  });

  it('reporta errores de red, HTTP y JSON inválido sin inventar actualizaciones', async () => {
    const root = makeTempDir();
    (FileManager as any).rootDir = root;
    const cacheFilePath = path.join(root, 'config', 'update-state.json');
    const historyFilePath = path.join(root, 'config', 'update-history.json');

    const netErr = await UpdateService.checkForUpdate({
      force: true,
      cacheFilePath,
      historyFilePath,
      fetcher: (async () => { throw new Error('sin red'); }) as unknown as typeof fetch,
    });
    expect(netErr.success).toBe(false);
    expect(netErr.updateAvailable).toBe(false);
    expect(netErr.error).toContain('sin red');

    const httpErr = await UpdateService.checkForUpdate({
      force: true,
      cacheFilePath,
      historyFilePath,
      fetcher: (async () => new Response('rate limit', { status: 403 })) as unknown as typeof fetch,
    });
    expect(httpErr.success).toBe(false);
    expect(httpErr.error).toContain('403');

    const badJson = await UpdateService.checkForUpdate({
      force: true,
      cacheFilePath,
      historyFilePath,
      fetcher: (async () => new Response('<html>oops</html>', { status: 200 })) as unknown as typeof fetch,
    });
    expect(badJson.success).toBe(false);
    expect(badJson.error).toContain('JSON');
  });
});

describe('UpdateService: integridad, rechazo de hash incorrecto y recuperación', () => {
  it('rechaza Releases que no son posteriores o que carecen de activos obligatorios', async () => {
    const same = await UpdateService.installRelease(makeRelease({ tag_name: `v${APP_CONSTANTS.VERSION}` }));
    expect(same.success).toBe(false);
    expect(same.error).toContain('no es posterior');

    const incomplete = await UpdateService.installRelease(makeRelease({ tag_name: NEXT_TAG, assets: [] }));
    expect(incomplete.success).toBe(false);
    expect(incomplete.error).toContain('SHA256SUMS.txt');
  });

  it('rechaza paquetes con SHA-256 incorrecto o URL HTTP insegura sin tocar datos', async () => {
    const root = makeTempDir();
    (FileManager as any).rootDir = root;
    const appDir = path.join(root, 'app');
    const settingsFile = path.join(root, 'config', 'settings.json');
    fs.mkdirSync(appDir, { recursive: true });
    fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
    fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ name: '@wattpad/cli', version: APP_CONSTANTS.VERSION }));
    fs.writeFileSync(settingsFile, JSON.stringify({ autoUpdates: false }));

    const zipName = `wattpad-cli-v${NEXT_VERSION}.zip`;
    const insecureRelease = makeRelease({
      tag_name: NEXT_TAG,
      assets: [
        { name: zipName, browser_download_url: `http://example.com/${zipName}` },
        { name: 'SHA256SUMS.txt', browser_download_url: 'https://example.com/SHA256SUMS.txt' },
      ],
    });
    const insecure = await UpdateService.installRelease(insecureRelease, { appDirectory: appDir, dataDirectory: root });
    expect(insecure.success).toBe(false);
    expect(insecure.error).toContain('HTTPS');

    const payload = Buffer.from('not-a-valid-zip-but-has-hash-mismatch');
    const wrongHash = '0'.repeat(64);
    const badHash = await UpdateService.installRelease(makeRelease({ tag_name: NEXT_TAG }), {
      appDirectory: appDir,
      dataDirectory: root,
      fetcher: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('SHA256SUMS.txt')) return new Response(`${wrongHash}  ${zipName}\n`, { status: 200 });
        return new Response(payload, { status: 200 });
      }) as unknown as typeof fetch,
    });
    expect(badHash.success).toBe(false);
    expect(badHash.error).toContain('SHA-256');
    expect(JSON.parse(fs.readFileSync(settingsFile, 'utf8')).autoUpdates).toBe(false);
  });

  it('restaura una copia de seguridad sin tocar configuración ni manuscritos', () => {
    const root = makeTempDir();
    const appDir = path.join(root, 'app');
    const backupDir = path.join(root, 'app-backup-1');
    const manuscript = path.join(root, 'manuscripts', 'stories', 'mi-novela', 'story.json');
    fs.mkdirSync(appDir, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });
    fs.mkdirSync(path.dirname(manuscript), { recursive: true });
    fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ version: '0.0.8' }));
    fs.writeFileSync(path.join(backupDir, 'package.json'), JSON.stringify({ version: '0.0.7' }));
    fs.writeFileSync(manuscript, JSON.stringify({ title: 'Mi novela' }));

    const restored = UpdateService.restoreBackup(backupDir, { appDirectory: appDir, dataDirectory: root });
    expect(restored.success).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8')).version).toBe('0.0.7');
    expect(JSON.parse(fs.readFileSync(manuscript, 'utf8')).title).toBe('Mi novela');

    const realHash = crypto.createHash('sha256').update('ok').digest('hex');
    expect(realHash.length).toBe(64);
  });
});

describe('UpdatesView: presentación al día y con actualización', () => {
  it('muestra estado al día, versión y notas reales sin botón de instalar', async () => {
    const root = makeTempDir();
    (FileManager as any).rootDir = root;
    const view = new UpdatesView(() => {});
    (view as any).result = {
      success: true,
      enabled: true,
      updateAvailable: false,
      installedVersion: '0.0.7',
      latestVersion: '0.0.7',
      channel: 'stable',
      checkedAt: '2026-12-28T12:00:00Z',
      release: makeRelease({ tag_name: 'v0.0.7', body: '- Mejoras reales de v0.0.7' }),
    };
    const lines = view.render(100, 30);
    expect(lines.length).toBe(29);
    expect(lines.every((line) => visibleLength(line) <= 100)).toBe(true);
    const text = stripAnsi(lines.join('\n'));
    expect(text).toContain('v0.0.7');
    expect(text).toContain('al día');
    expect(text).not.toContain('I Instalar');
    // Al desplazarse hacia abajo aparecen las notas reales de la Release.
    await view.handleKey({ key: 'pagedown', ctrl: false, shift: false, alt: false, raw: 'pagedown' });
    const scrolled = stripAnsi(view.render(100, 30).join('\n'));
    expect(scrolled).toContain('Mejoras reales de v0.0.7');
  });

  it('muestra opción de instalar cuando existe una actualización disponible', () => {
    const root = makeTempDir();
    (FileManager as any).rootDir = root;
    const view = new UpdatesView(() => {});
    (view as any).result = {
      success: true,
      enabled: true,
      updateAvailable: true,
      installedVersion: '0.0.7',
      latestVersion: '0.0.8',
      channel: 'stable',
      checkedAt: '2026-12-28T12:00:00Z',
      release: makeRelease({ tag_name: 'v0.0.8', body: '- Nueva función v0.0.8' }),
    };
    const lines = view.render(100, 30);
    const text = stripAnsi(lines.join('\n'));
    expect(text).toContain('actualización disponible');
    expect(text).toContain('I Instalar');
    expect(text).toContain('v0.0.8');
  });
});
