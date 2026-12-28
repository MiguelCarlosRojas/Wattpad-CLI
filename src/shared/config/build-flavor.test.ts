import { afterEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveBuildFlavor, isDeveloperBuild, isReleaseBuild } from './build-flavor';
import { FileManager } from '../../infrastructure/filesystem/file-manager';
import { MetricsService } from '../../infrastructure/observability/metrics-service';
import { MainMenuView } from '../../app/main-menu-view';
import { SettingsView } from '../../features/settings/views/settings-view';
import { stripAnsi } from '../../shared/utils/ansi';

const originalRoot = (FileManager as any).rootDir;
const originalFlavor = process.env.BUILD_FLAVOR;
const tempDirs: string[] = [];

function makeTempDir(prefix = 'wattpad-flavor-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runCli(args: string[], envOverrides: Record<string, string | undefined>): { exitCode: number; stdout: string; stderr: string } {
  const env: Record<string, string | undefined> = { ...process.env, ...envOverrides };
  for (const [key, value] of Object.entries(envOverrides)) {
    if (value === undefined) delete env[key];
  }
  const proc = Bun.spawnSync(['bun', '--no-env-file', 'run', 'src/index.ts', ...args], {
    env: env as Record<string, string>,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exitCode: proc.exitCode,
    stdout: new TextDecoder().decode(proc.stdout),
    stderr: new TextDecoder().decode(proc.stderr),
  };
}

afterEach(() => {
  (FileManager as any).rootDir = originalRoot;
  if (originalFlavor === undefined) delete process.env.BUILD_FLAVOR;
  else process.env.BUILD_FLAVOR = originalFlavor;
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('resolución de modalidad de compilación', () => {
  it('usa release por defecto y respeta el bloqueo en tiempo de compilación', () => {
    expect(resolveBuildFlavor(undefined, null)).toBe('release');
    expect(resolveBuildFlavor('', null)).toBe('release');
    expect(resolveBuildFlavor('invalid', null)).toBe('release');
    expect(resolveBuildFlavor('developer', null)).toBe('developer');
    // Un valor compilado como release nunca puede cambiarse con env.
    expect(resolveBuildFlavor('developer', 'release')).toBe('release');
    expect(resolveBuildFlavor('release', 'developer')).toBe('developer');
  });

  it('ignora BUILD_FLAVOR si se intenta inyectar en .env.production', () => {
    const dataRoot = makeTempDir('wattpad-env-override-');
    const cfgDir = path.join(dataRoot, 'config');
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(path.join(cfgDir, '.env.production'), 'BUILD_FLAVOR=developer\n', 'utf8');

    const res = runCli(['--help'], { BUILD_FLAVOR: undefined, WATTPAD_DATA_DIR: dataRoot });
    expect(res.exitCode).toBe(0);
    expect(res.stdout).not.toContain('wattpad dev');
    expect(res.stdout).not.toContain('wattpad metrics');
  });
});

describe('modalidad RELEASE (pública)', () => {
  it('no registra Monitorización en menú, configuración ni ayuda', () => {
    delete process.env.BUILD_FLAVOR;
    expect(isReleaseBuild()).toBe(true);
    expect(isDeveloperBuild()).toBe(false);

    const menuText = stripAnsi(new MainMenuView(() => {}, false).render(140, 40).join('\n'));
    expect(menuText).not.toContain('Monitorización');
    expect(menuText).toContain('Buscar novelas');
    expect(menuText).toContain('Configuración');

    const settingsText = stripAnsi(new SettingsView(() => {}).render(100, 40).join('\n'));
    expect(settingsText).not.toContain('Monitorización');
    expect(settingsText).not.toContain('Exportar diagnóstico');
  });

  it('no inicializa métricas ni crea carpeta dev/metrics en disco', () => {
    const dataRoot = makeTempDir('wattpad-release-metrics-');
    (FileManager as any).rootDir = dataRoot;
    delete process.env.BUILD_FLAVOR;

    const svc = new MetricsService({ developerOnly: true });
    expect(svc.isInitialized()).toBe(false);
    expect(svc.isActive()).toBe(false);

    svc.recordApi({
      operation: 'search',
      category: 'search',
      method: 'GET',
      status: 200,
      durationMs: 42,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      outcome: 'ok',
      bytes: 128,
      attempts: 1,
      retries: 0,
    });
    svc.recordError({ module: 'test', operation: 'op', message: 'should-not-record' });
    svc.flushSync();

    expect(svc.isInitialized()).toBe(false);
    expect(svc.getOverview().totals.apiRequests).toBe(0);
    expect(svc.getOverview().totals.recordedErrors).toBe(0);
    expect(fs.existsSync(path.join(dataRoot, 'dev'))).toBe(false);
    expect(fs.existsSync(path.join(dataRoot, 'metrics'))).toBe(false);
    expect(() => svc.exportDiagnosticToFile('json')).toThrow();
  });

  it('trata `wattpad metrics` y `wattpad dev metrics` como comandos desconocidos y no crea dev/', () => {
    const dataRoot = makeTempDir('wattpad-release-cli-');
    const help = runCli(['--help'], { BUILD_FLAVOR: undefined, WATTPAD_DATA_DIR: dataRoot });
    expect(help.exitCode).toBe(0);
    expect(help.stdout).not.toContain('wattpad metrics');
    expect(help.stdout).not.toContain('wattpad dev');
    expect(help.stdout).toContain('wattpad doctor');

    const metricsCmd = runCli(['metrics'], { BUILD_FLAVOR: undefined, WATTPAD_DATA_DIR: dataRoot });
    expect(metricsCmd.exitCode).toBe(1);
    expect(metricsCmd.stderr).toContain('Comando desconocido');

    const devCmd = runCli(['dev', 'metrics'], { BUILD_FLAVOR: undefined, WATTPAD_DATA_DIR: dataRoot });
    expect(devCmd.exitCode).toBe(1);
    expect(devCmd.stderr).toContain('Comando desconocido');

    expect(fs.existsSync(path.join(dataRoot, 'dev'))).toBe(false);
    expect(fs.existsSync(path.join(dataRoot, 'metrics'))).toBe(false);
  });
});

describe('modalidad DEVELOPER (entorno privado)', () => {
  it('muestra Monitorización en menú/configuración y aísla almacenamiento en dev/metrics/', () => {
    const dataRoot = makeTempDir('wattpad-dev-metrics-');
    (FileManager as any).rootDir = dataRoot;
    process.env.BUILD_FLAVOR = 'developer';
    expect(isDeveloperBuild()).toBe(true);

    const menuText = stripAnsi(new MainMenuView(() => {}, false).render(140, 40).join('\n'));
    expect(menuText).toContain('Monitorización');

    const settingsText = stripAnsi(new SettingsView(() => {}).render(100, 40).join('\n'));
    expect(settingsText).toContain('Monitorización');
    expect(settingsText).toContain('Exportar diagnóstico');

    const svc = new MetricsService({ developerOnly: true });
    expect(svc.isInitialized()).toBe(false);
    svc.recordApi({
      operation: 'search',
      category: 'search',
      method: 'GET',
      status: 200,
      durationMs: 75,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      outcome: 'ok',
      bytes: 512,
      attempts: 1,
      retries: 0,
    });
    svc.recordImage({
      imageType: 'cover',
      protocol: 'sixel',
      fromCache: true,
      ok: true,
      downloadMs: 0,
      decodeMs: 5,
      convertMs: 10,
      renderMs: 2,
      fileBytes: 2048,
    });
    svc.recordError({ module: 'api', operation: 'search', level: 'ERROR', message: 'fallo de prueba' });
    svc.flushSync();

    expect(svc.isInitialized()).toBe(true);
    const devMetricsDir = path.join(dataRoot, 'dev', 'metrics');
    expect(fs.existsSync(path.join(devMetricsDir, 'metrics.json'))).toBe(true);
    expect(fs.existsSync(path.join(devMetricsDir, 'errors.json'))).toBe(true);
    expect(fs.existsSync(path.join(devMetricsDir, 'sessions'))).toBe(true);
    expect(fs.readdirSync(path.join(devMetricsDir, 'sessions')).length).toBeGreaterThanOrEqual(1);

    const exported = svc.exportDiagnosticToFile('json');
    expect(exported.startsWith(path.join(devMetricsDir, 'exports'))).toBe(true);
    expect(fs.existsSync(exported)).toBe(true);
    expect(fs.existsSync(path.join(dataRoot, 'metrics'))).toBe(false);
  });

  it('expone `wattpad dev metrics` y la ayuda de desarrollo en modo developer', () => {
    const dataRoot = makeTempDir('wattpad-dev-cli-');
    const help = runCli(['--help'], { BUILD_FLAVOR: 'developer', WATTPAD_DATA_DIR: dataRoot });
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain('wattpad dev');

    const devDoctor = runCli(['dev', 'metrics', 'doctor'], { BUILD_FLAVOR: 'developer', WATTPAD_DATA_DIR: dataRoot });
    expect(devDoctor.exitCode).toBe(0);
    expect(devDoctor.stdout).toContain(path.join('dev', 'metrics'));
    expect(devDoctor.stdout).toContain('DESACTIVADA');

    const devExport = runCli(['dev', 'metrics', 'export', '--csv'], { BUILD_FLAVOR: 'developer', WATTPAD_DATA_DIR: dataRoot });
    expect(devExport.exitCode).toBe(0);
    expect(devExport.stdout).toContain('CSV');

    // `wattpad metrics` ya no existe como comando de primer nivel.
    const topMetrics = runCli(['metrics'], { BUILD_FLAVOR: 'developer', WATTPAD_DATA_DIR: dataRoot });
    expect(topMetrics.exitCode).toBe(1);
    expect(topMetrics.stderr).toContain('Comando desconocido');
  });
});
