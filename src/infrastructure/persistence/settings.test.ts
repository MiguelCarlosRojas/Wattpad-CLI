import { afterEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileManager } from '../filesystem/file-manager';
import { getDefaultSettings, LocalStore } from './local-store';
import { applyRuntimeSettings } from './settings-runtime';
import { SettingsView } from '../../features/settings/views/settings-view';
import { stripAnsi, visibleLength } from '../../shared/utils/ansi';

const originalRoot = (FileManager as any).rootDir;
const originalProtocol = process.env.WATTPAD_IMAGE_PROTOCOL;
const tempDirs: string[] = [];

function makeTempRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wattpad-settings-test-'));
  tempDirs.push(dir);
  (FileManager as any).rootDir = dir;
  return dir;
}

afterEach(() => {
  (FileManager as any).rootDir = originalRoot;
  if (originalProtocol === undefined) delete process.env.WATTPAD_IMAGE_PROTOCOL;
  else process.env.WATTPAD_IMAGE_PROTOCOL = originalProtocol;
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('persistencia de configuración y actualizaciones automáticas', () => {
  it('usa valores por defecto seguros con actualizaciones automáticas activadas', () => {
    makeTempRoot();
    const defaults = getDefaultSettings();
    expect(defaults.autoUpdates).toBe(true);
    expect(defaults.updateChannel).toBe('stable');
    expect(defaults.metricsEnabled).toBe(true);
    expect(LocalStore.loadSettings().autoUpdates).toBe(true);
  });

  it('persiste activar y desactivar actualizaciones automáticas y conserva claves desconocidas', () => {
    const root = makeTempRoot();
    const file = path.join(root, 'config', 'settings.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ customKey: 'preserve-me', autoUpdates: true }));

    const off = { ...LocalStore.loadSettings(), autoUpdates: false, updateCheckIntervalHours: 24, imageQuality: 'balanced' as const };
    LocalStore.saveSettings(off);

    const reloaded = LocalStore.loadSettings();
    expect(reloaded.autoUpdates).toBe(false);
    expect(reloaded.updateCheckIntervalHours).toBe(24);
    expect(reloaded.imageQuality).toBe('balanced');
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).customKey).toBe('preserve-me');

    LocalStore.saveSettings({ ...reloaded, autoUpdates: true });
    expect(LocalStore.loadSettings().autoUpdates).toBe(true);
  });

  it('sanitiza valores fuera de rango sin corromper preferencias', () => {
    const root = makeTempRoot();
    const file = path.join(root, 'config', 'settings.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
      autoUpdates: 'yes',
      updateCheckIntervalHours: 9999,
      metricsRetentionDays: 0,
      imageProtocol: 'invalid-proto',
      imageQuality: 'ultra-fake',
    }));

    const loaded = LocalStore.loadSettings();
    expect(loaded.autoUpdates).toBe(true);
    expect(loaded.updateCheckIntervalHours).toBe(168);
    expect(loaded.metricsRetentionDays).toBe(1);
    expect(loaded.imageProtocol).toBe('auto');
    expect(loaded.imageQuality).toBe('high');
  });

  it('aplica protocolo en runtime y lo limpia al volver a auto', () => {
    makeTempRoot();
    const base = getDefaultSettings();
    applyRuntimeSettings({ ...base, imageProtocol: 'sixel' });
    expect(process.env.WATTPAD_IMAGE_PROTOCOL).toBe('sixel');
    applyRuntimeSettings({ ...base, imageProtocol: 'auto' });
    expect(process.env.WATTPAD_IMAGE_PROTOCOL).toBeUndefined();
  });
});

describe('SettingsView categorizada y adaptativa', () => {
  it('oculta monitorización y exportación de diagnóstico en modalidad release', () => {
    makeTempRoot();
    const prev = process.env.BUILD_FLAVOR;
    delete process.env.BUILD_FLAVOR;
    try {
      const view = new SettingsView(() => {});
      const sizes: Array<[number, number]> = [[40, 12], [60, 18], [80, 24], [100, 30], [140, 40], [180, 50]];
      for (const [width, height] of sizes) {
        const frame = view.render(width, height);
        expect(frame.length).toBe(height - 1);
        expect(frame.every((line) => visibleLength(line) <= width)).toBe(true);
      }

      const full = stripAnsi(view.render(100, 40).join('\n'));
      expect(full).toContain('General');
      expect(full).toContain('Terminal');
      expect(full).toContain('Imágenes');
      expect(full).toContain('Actualizaciones');
      expect(full).toContain('Datos');
      expect(full).not.toContain('Monitorización');
      expect(full).not.toContain('Exportar diagnóstico');
    } finally {
      if (prev === undefined) delete process.env.BUILD_FLAVOR;
      else process.env.BUILD_FLAVOR = prev;
    }
  });

  it('muestra monitorización y exportación de diagnóstico solo en modalidad developer', () => {
    makeTempRoot();
    const prev = process.env.BUILD_FLAVOR;
    process.env.BUILD_FLAVOR = 'developer';
    try {
      const view = new SettingsView(() => {});
      const full = stripAnsi(view.render(100, 40).join('\n'));
      expect(full).toContain('Monitorización');
      expect(full).toContain('Exportar diagnóstico');
    } finally {
      if (prev === undefined) delete process.env.BUILD_FLAVOR;
      else process.env.BUILD_FLAVOR = prev;
    }
  });
});
