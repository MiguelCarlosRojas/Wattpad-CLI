import { chromium, Browser, BrowserContext, Page } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuthProgress, BrowserAuthResult, UserSession } from '../../shared/types/auth.types';
import { env } from '../../shared/config/env.config';
import { WattpadApiClient } from '../wattpad/wattpad-api';

export interface BrowserIdentity {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
  description?: string;
  followers?: number;
  following?: number;
  publishedStories?: number;
}

export interface BrowserExecutable {
  path: string;
  name: string;
}

/** Accept only an identity asserted by Wattpad's authenticated page model. */
export function normalizeBrowserIdentity(value: unknown): BrowserIdentity | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Record<string, unknown>;
  if (candidate.authenticated !== true) return null;
  const username = typeof candidate.username === 'string' ? candidate.username.trim() : '';
  const idValue = candidate.id ?? candidate.externalId;
  const userId = typeof idValue === 'string' || typeof idValue === 'number' ? String(idValue).trim() : '';
  if (!username || !userId || /^(wattpad_user|user)$/i.test(username)) return null;
  const display = candidate.displayName ?? candidate.name;
  return {
    userId,
    username,
    displayName: typeof display === 'string' && display.trim() ? display.trim() : username,
    avatarUrl: typeof candidate.avatarUrl === 'string' ? candidate.avatarUrl : typeof candidate.avatar === 'string' ? candidate.avatar : undefined,
    description: typeof candidate.description === 'string' ? candidate.description : undefined,
    followers: typeof candidate.followers === 'number' && Number.isFinite(candidate.followers) ? candidate.followers : undefined,
    following: typeof candidate.following === 'number' && Number.isFinite(candidate.following) ? candidate.following : undefined,
    publishedStories: typeof candidate.publishedStories === 'number' && Number.isFinite(candidate.publishedStories) ? candidate.publishedStories : undefined,
  };
}

function isFile(filePath: string): boolean {
  try { return fs.statSync(filePath).isFile(); } catch { return false; }
}

function defaultWindowsBrowser(): string | undefined {
  if (process.platform !== 'win32') return undefined;
  try {
    const result = Bun.spawnSync([
      'reg.exe', 'query',
      'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice',
      '/v', 'ProgId',
    ], { stdout: 'pipe', stderr: 'ignore' });
    if (result.exitCode !== 0) return undefined;
    const output = new TextDecoder().decode(result.stdout);
    const progId = output.match(/ProgId\s+REG_SZ\s+([^\s]+)/i)?.[1]?.toLowerCase();
    if (progId?.includes('msedge')) return 'edge';
    if (progId?.includes('chrome')) return 'chrome';
    if (progId?.includes('brave')) return 'brave';
  } catch {}
  return undefined;
}

function pathCandidates(names: string[]): string[] {
  const extensions = process.platform === 'win32'
    ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';')
    : [''];
  const paths: string[] = [];
  for (const directory of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    for (const name of names) {
      for (const extension of extensions) {
        const candidate = path.join(directory.replace(/^"|"$/g, ''), name.toLowerCase().endsWith(extension.toLowerCase()) ? name : `${name}${extension}`);
        if (isFile(candidate)) paths.push(candidate);
      }
    }
  }
  return paths;
}

export class BrowserAuth {
  public static findBrowserExecutable(): BrowserExecutable | null {
    const configuredPath = env.WATTPAD_BROWSER_EXECUTABLE_PATH;
    if (configuredPath) {
      return isFile(configuredPath) ? { path: configuredPath, name: path.basename(configuredPath) } : null;
    }

    const defaultBrowser = defaultWindowsBrowser();
    const edge = [
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ];
    const chrome = [
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(os.homedir(), 'AppData', 'Local', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ];
    const brave = [
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(os.homedir(), 'AppData', 'Local', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    ];
    const candidates = process.platform === 'win32'
      ? defaultBrowser === 'chrome' ? [...chrome, ...edge, ...brave] : defaultBrowser === 'brave' ? [...brave, ...edge, ...chrome] : [...edge, ...chrome, ...brave]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
          ]
        : [
            '/usr/bin/google-chrome', '/usr/bin/microsoft-edge', '/usr/bin/chromium',
            '/usr/bin/chromium-browser', '/usr/bin/brave-browser',
          ];

    for (const candidate of [...candidates, ...pathCandidates(process.platform === 'win32' ? ['msedge.exe', 'chrome.exe', 'brave.exe'] : ['google-chrome', 'microsoft-edge', 'chromium', 'chromium-browser', 'brave-browser'])]) {
      if (isFile(candidate)) return { path: candidate, name: path.basename(candidate) };
    }
    return null;
  }

  private static async readAuthenticatedIdentity(page: Page): Promise<BrowserIdentity | null> {
    try {
      const pageIdentity = await page.evaluate(() => {
        const wattpad = (window as any).wattpad;
        const utils = wattpad?.utils;
        if (typeof utils?.currentUser !== 'function') return null;
        const model = utils.currentUser();
        if (!model || typeof model.authenticated !== 'function' || !model.authenticated()) return null;
        const attributes = typeof model.get === 'function' ? {
          id: model.get('id'),
          externalId: model.get('externalId'),
          username: model.get('username'),
          name: model.get('name'),
          avatar: model.get('avatar'),
          description: model.get('description'),
          followers: model.get('numFollowers'),
          following: model.get('numFollowing'),
          publishedStories: model.get('numStoriesPublished'),
        } : wattpad.currentUser;
        if (!attributes || typeof attributes !== 'object') return null;
        const username = attributes.username || utils.getCurrentUserAttr?.('username');
        return {
          authenticated: true,
          id: attributes.id,
          externalId: attributes.externalId,
          username,
          displayName: attributes.name || attributes.displayName,
          avatar: attributes.avatar,
          description: attributes.description,
          followers: attributes.followers,
          following: attributes.following,
          publishedStories: attributes.publishedStories,
        };
      });
      return normalizeBrowserIdentity(pageIdentity);
    } catch {
      return null;
    }
  }

  private static async pause(signal: AbortSignal, durationMs: number): Promise<void> {
    if (signal.aborted) return;
    await new Promise<void>((resolve) => {
      const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); resolve(); };
      const timer = setTimeout(finish, durationMs);
      signal.addEventListener('abort', finish, { once: true });
    });
  }

  public static async launchAuthFlow(
    mode: 'login' | 'register',
    options: { signal?: AbortSignal; onProgress?: AuthProgress } = {},
  ): Promise<BrowserAuthResult> {
    const signal = options.signal || new AbortController().signal;
    const progress = options.onProgress || (() => {});
    if (signal.aborted) return { success: false, reason: 'cancelled', message: 'Inicio de sesión cancelado.' };

    const executable = this.findBrowserExecutable();
    if (!executable) {
      const configured = env.WATTPAD_BROWSER_EXECUTABLE_PATH;
      return {
        success: false,
        reason: 'browser-not-found',
        message: configured
          ? `No se encontró el navegador configurado en ${configured}. Corrige WATTPAD_BROWSER_EXECUTABLE_PATH.`
          : 'No se encontró Chrome, Edge ni Brave. Instala uno o configura WATTPAD_BROWSER_EXECUTABLE_PATH.',
      };
    }

    let browser: Browser | null = null;
    let context: BrowserContext | null = null;
    let openedWattpad = false;
    const targetUrl = mode === 'login' ? env.WATTPAD_AUTH_URL : `${env.WATTPAD_BASE_URL}/register`;
    const deadline = Date.now() + env.WATTPAD_AUTH_TIMEOUT_MS;

    try {
      progress(`✓ Navegador detectado: ${executable.name}.`);
      progress('Abriendo una ventana aislada de Wattpad…');
      browser = await chromium.launch({ executablePath: executable.path, headless: false });
      context = await browser.newContext({ viewport: { width: 1100, height: 800 } });
      const page = await context.newPage();
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: env.WATTPAD_TIMEOUT_MS });
      openedWattpad = true;
      progress('✓ Wattpad abierto. Inicia sesión en la ventana y completa cualquier verificación solicitada.');

      let lastWaitingMessage = 0;
      while (Date.now() < deadline) {
        if (signal.aborted) return { success: false, reason: 'cancelled', message: 'Inicio de sesión cancelado.' };
        const pages = context.pages().filter((candidate) => !candidate.isClosed());
        if (!pages.length) return { success: false, reason: 'cancelled', message: 'La ventana de Wattpad se cerró antes de completar el inicio de sesión.' };

        for (const candidate of pages) {
          if (!candidate.url().startsWith(env.WATTPAD_BASE_URL)) continue;
          const identity = await this.readAuthenticatedIdentity(candidate);
          if (!identity) continue;
          progress('◉ Sesión reconocida por la aplicación web de Wattpad. Comprobando el perfil…');

          const cookies = await context.cookies(env.WATTPAD_BASE_URL);
          const cookieMap = Object.fromEntries(cookies.map((cookie) => [cookie.name, cookie.value]));
          if (!Object.keys(cookieMap).length) {
            return { success: false, reason: 'not-authenticated', message: 'Wattpad mostró una cuenta, pero no entregó cookies de sesión utilizables. No se guardó la sesión.' };
          }

          const now = new Date().toISOString();
          const candidateSession: UserSession = {
            userId: identity.userId,
            username: identity.username,
            displayName: identity.displayName,
            avatarUrl: identity.avatarUrl,
            cookies: cookieMap,
            createdAt: now,
            lastVerifiedAt: now,
            verified: false,
          };
          // Wattpad's authenticated currentUser model proves the identity. The public
          // profile endpoint is best-effort and may reject app-origin cookies, so
          // retain only real fields supplied by Wattpad when enrichment is unavailable.
          const remoteProfile = await WattpadApiClient.getProfile(identity.username, candidateSession, identity.userId);
          const profile = remoteProfile || {
            id: identity.userId,
            username: identity.username,
            displayName: identity.displayName,
            avatarUrl: identity.avatarUrl,
            description: identity.description,
            followers: identity.followers,
            following: identity.following,
            publishedStories: identity.publishedStories,
            fetchedAt: now,
          };
          const session: UserSession = {
            ...candidateSession,
            userId: profile.id,
            username: profile.username,
            displayName: profile.displayName || identity.displayName,
            avatarUrl: profile.avatarUrl || identity.avatarUrl,
            profile,
            verified: true,
          };
          progress(remoteProfile
            ? 'Identity and remote profile verified. Saving protected session...'
            : 'Identity confirmed by Wattpad. Remote profile unavailable; saving available account fields...');
          return { success: true, session };
        }

        if (!openedWattpad) return { success: false, reason: 'wattpad-unavailable', message: 'No se pudo abrir Wattpad en el navegador.' };
        if (Date.now() - lastWaitingMessage > 15_000) {
          progress('Esperando a que completes el inicio de sesión en Wattpad… Pulsa Esc para cancelar.');
          lastWaitingMessage = Date.now();
        }
        await this.pause(signal, 800);
      }
      return { success: false, reason: 'timeout', message: `No se completó la autenticación en ${Math.ceil(env.WATTPAD_AUTH_TIMEOUT_MS / 60_000)} minutos. Puedes reintentar.` };
    } catch (error) {
      if (signal.aborted) return { success: false, reason: 'cancelled', message: 'Inicio de sesión cancelado.' };
      const detail = error instanceof Error ? error.message : 'Error desconocido';
      return openedWattpad
        ? { success: false, reason: 'wattpad-unavailable', message: `La ventana se abrió, pero Wattpad no respondió correctamente: ${detail}` }
        : { success: false, reason: 'browser-launch-failed', message: `No se pudo iniciar ${executable.name}: ${detail}` };
    } finally {
      try { await context?.close(); } catch {}
      try { await browser?.close(); } catch {}
    }
  }
}
