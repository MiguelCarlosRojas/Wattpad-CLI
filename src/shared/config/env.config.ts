import fs from 'fs';
import path from 'path';

export interface EnvConfig {
  NODE_ENV: 'production' | 'development' | 'test';
  APP_ENV: 'production' | 'development' | 'staging';
  LOG_LEVEL: 'silent' | 'error' | 'warn' | 'info' | 'debug';
  WATTPAD_BASE_URL: string;
  WATTPAD_API_BASE: string;
  WATTPAD_TIMEOUT_MS: number;
  WATTPAD_USER_AGENT: string;
  WATTPAD_VAULT_SALT: string;
  WATTPAD_BROWSER_EXECUTABLE_PATH?: string;
  WATTPAD_BROWSER_HEADLESS: boolean;
  WATTPAD_DATA_DIR?: string;
  WATTPAD_AUTOSAVE_INTERVAL: number;
}

function loadProductionEnvFile(): void {
  const filePath = path.resolve(process.cwd(), '.env.production');
  if (!fs.existsSync(filePath)) return;
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match || process.env[match[1]] !== undefined) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[match[1]] = value;
  }
}

function enumValue<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T): T {
  return value && allowed.includes(value as T) ? value as T : fallback;
}

function positiveNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadEnv(): EnvConfig {
  loadProductionEnvFile();
  return {
    NODE_ENV: enumValue(process.env.NODE_ENV, ['production', 'development', 'test'], 'production'),
    APP_ENV: enumValue(process.env.APP_ENV, ['production', 'development', 'staging'], 'production'),
    LOG_LEVEL: enumValue(process.env.LOG_LEVEL, ['silent', 'error', 'warn', 'info', 'debug'], 'info'),
    WATTPAD_BASE_URL: process.env.WATTPAD_BASE_URL || 'https://www.wattpad.com',
    WATTPAD_API_BASE: process.env.WATTPAD_API_BASE || 'https://www.wattpad.com/api/v3',
    WATTPAD_TIMEOUT_MS: positiveNumber(process.env.WATTPAD_TIMEOUT_MS, 10_000),
    WATTPAD_USER_AGENT: process.env.WATTPAD_USER_AGENT || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    WATTPAD_VAULT_SALT: process.env.WATTPAD_VAULT_SALT || 'wattpad-sovereign-salt',
    WATTPAD_BROWSER_EXECUTABLE_PATH: process.env.WATTPAD_BROWSER_EXECUTABLE_PATH,
    WATTPAD_BROWSER_HEADLESS: process.env.WATTPAD_BROWSER_HEADLESS === 'true',
    WATTPAD_DATA_DIR: process.env.WATTPAD_DATA_DIR,
    WATTPAD_AUTOSAVE_INTERVAL: positiveNumber(process.env.WATTPAD_AUTOSAVE_INTERVAL, 20),
  };
}

export const env: EnvConfig = loadEnv();
