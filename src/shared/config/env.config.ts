import fs from 'fs';
import os from 'os';
import path from 'path';

export type UpdateChannel = 'stable' | 'beta';

export interface EnvConfig {
  NODE_ENV: 'production' | 'development' | 'test';
  APP_ENV: 'production' | 'development' | 'staging';
  LOG_LEVEL: 'silent' | 'error' | 'warn' | 'info' | 'debug';
  WATTPAD_BASE_URL: string;
  WATTPAD_API_BASE_URL: string;
  WATTPAD_AUTH_URL: string;
  WATTPAD_TIMEOUT_MS: number;
  WATTPAD_AUTH_TIMEOUT_MS: number;
  WATTPAD_USER_AGENT: string;
  WATTPAD_VAULT_SALT: string;
  WATTPAD_BROWSER_EXECUTABLE_PATH?: string;
  WATTPAD_BROWSER_HEADLESS: boolean;
  WATTPAD_DATA_DIR?: string;
  WATTPAD_AUTOSAVE_INTERVAL: number;
  GITHUB_API_BASE_URL: string;
  GITHUB_REPOSITORY: string;
  RENDER_BASE_URL: string;
  UPDATE_CHECK_ENABLED: boolean;
  UPDATE_CHANNEL: UpdateChannel;
  UPDATE_CHECK_INTERVAL_HOURS: number;
}

const BLOCKED_ENV_FILE_KEYS = new Set(['BUILD_FLAVOR', '__WATTPAD_BUILD_FLAVOR__']);

function parseEnvFile(filePath: string, protectedNames: Set<string>, loadedNames: Set<string>, allowOverride: boolean): void {
  if (!fs.existsSync(filePath)) return;
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match || BLOCKED_ENV_FILE_KEYS.has(match[1]) || protectedNames.has(match[1]) || (loadedNames.has(match[1]) && !allowOverride)) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[match[1]] = value;
    loadedNames.add(match[1]);
  }
}

function loadEnvironmentFiles(): void {
  const protectedNames = new Set(Object.keys(process.env));
  const loadedNames = new Set<string>();
  // Development config is resolved from this module, never from an arbitrary cwd.
  const projectConfig = path.resolve(import.meta.dir, '../../../.env.production');
  parseEnvFile(projectConfig, protectedNames, loadedNames, false);
  // The installed app keeps personal production config outside the replaceable app folder.
  const dataRoot = process.env.WATTPAD_DATA_DIR
    ? path.resolve(process.env.WATTPAD_DATA_DIR)
    : path.join(os.homedir(), '.wattpad');
  const userConfig = path.join(dataRoot, 'config', '.env.production');
  // Process variables win, then per-user settings override project defaults.
  parseEnvFile(userConfig, protectedNames, loadedNames, true);
}

function enumValue<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T): T {
  return value && allowed.includes(value as T) ? value as T : fallback;
}

function positiveNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function booleanValue(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return value.toLowerCase() === 'true' || value === '1';
}

export function loadEnv(): EnvConfig {
  loadEnvironmentFiles();
  const wattpadBase = (process.env.WATTPAD_BASE_URL || 'https://www.wattpad.com').replace(/\/$/, '');
  const apiBase = process.env.WATTPAD_API_BASE_URL || process.env.WATTPAD_API_BASE || `${wattpadBase}/api/v3`;
  return {
    NODE_ENV: enumValue(process.env.NODE_ENV, ['production', 'development', 'test'], 'production'),
    APP_ENV: enumValue(process.env.APP_ENV, ['production', 'development', 'staging'], 'production'),
    LOG_LEVEL: enumValue(process.env.LOG_LEVEL, ['silent', 'error', 'warn', 'info', 'debug'], 'info'),
    WATTPAD_BASE_URL: wattpadBase,
    WATTPAD_API_BASE_URL: apiBase.replace(/\/$/, ''),
    WATTPAD_AUTH_URL: process.env.WATTPAD_AUTH_URL || `${wattpadBase}/login`,
    WATTPAD_TIMEOUT_MS: positiveNumber(process.env.WATTPAD_TIMEOUT_MS, 10_000),
    WATTPAD_AUTH_TIMEOUT_MS: positiveNumber(process.env.WATTPAD_AUTH_TIMEOUT_MS, 300_000),
    WATTPAD_USER_AGENT: process.env.WATTPAD_USER_AGENT || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    WATTPAD_VAULT_SALT: process.env.WATTPAD_VAULT_SALT || 'wattpad-sovereign-salt',
    WATTPAD_BROWSER_EXECUTABLE_PATH: process.env.WATTPAD_BROWSER_EXECUTABLE_PATH,
    WATTPAD_BROWSER_HEADLESS: booleanValue(process.env.WATTPAD_BROWSER_HEADLESS, false),
    WATTPAD_DATA_DIR: process.env.WATTPAD_DATA_DIR,
    WATTPAD_AUTOSAVE_INTERVAL: positiveNumber(process.env.WATTPAD_AUTOSAVE_INTERVAL, 20),
    GITHUB_API_BASE_URL: (process.env.GITHUB_API_BASE_URL || 'https://api.github.com').replace(/\/$/, ''),
    GITHUB_REPOSITORY: process.env.GITHUB_REPOSITORY || 'MiguelCarlosRojas/Wattpad-CLI',
    RENDER_BASE_URL: (process.env.RENDER_BASE_URL || 'https://wattpad-cli.onrender.com').replace(/\/$/, ''),
    UPDATE_CHECK_ENABLED: booleanValue(process.env.UPDATE_CHECK_ENABLED, true),
    UPDATE_CHANNEL: enumValue(process.env.UPDATE_CHANNEL, ['stable', 'beta'], 'stable'),
    UPDATE_CHECK_INTERVAL_HOURS: positiveNumber(process.env.UPDATE_CHECK_INTERVAL_HOURS, 12),
  };
}

export const env: EnvConfig = loadEnv();
