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

  /** A username is only a navigation hint here; it never proves authentication. */
  private static async readProfileNavigationHint(page: Page): Promise<string | null> {
    try {
      const hint = await page.evaluate(() => {
        const current = new URL(location.href);
        const routeMatch = current.pathname.match(/^\/user\/([^/]+)/i);
        if (routeMatch) return decodeURIComponent(routeMatch[1]);
        const value = (window as any).wattpad?.utils?.getCurrentUserAttr?.('username');
        if (typeof value === 'string' && value.trim()) return value.trim();
        const anchor = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'))
          .map((node) => { try { return new URL(node.href); } catch { return null; } })
          .find((url) => url?.origin === location.origin && /^\/user\/[^/]+\/?$/i.test(url.pathname));
        const match = anchor?.pathname.match(/^\/user\/([^/]+)/i);
        return match ? decodeURIComponent(match[1]) : null;
      });
      return typeof hint === 'string' && /^[\p{L}\p{N}_.-]{1,50}$/u.test(hint) ? hint : null;
    } catch { return null; }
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
      const profileInitialized = new WeakSet<Page>();
      while (Date.now() < deadline) {
        if (signal.aborted) return { success: false, reason: 'cancelled', message: 'Inicio de sesión cancelado.' };
        const pages = context.pages().filter((candidate) => !candidate.isClosed());
        if (!pages.length) return { success: false, reason: 'cancelled', message: 'La ventana de Wattpad se cerró antes de completar el inicio de sesión.' };

        for (const candidate of pages) {
          if (!candidate.url().startsWith(env.WATTPAD_BASE_URL)) continue;
          let identity = await this.readAuthenticatedIdentity(candidate);
          if (!identity) {
            const navigationHint = await this.readProfileNavigationHint(candidate);
            if (!navigationHint || profileInitialized.has(candidate)) continue;
            profileInitialized.add(candidate);
            progress('Inicializando la sesión de Wattpad y comprobando la identidad...');
            await candidate.goto(`${env.WATTPAD_BASE_URL}/user/${encodeURIComponent(navigationHint)}`, {
              waitUntil: 'domcontentloaded', timeout: Math.max(1_000, Math.min(env.WATTPAD_TIMEOUT_MS, deadline - Date.now())),
            });
            continue;
          }
          progress('◉ Sesión reconocida por la aplicación web de Wattpad. Comprobando el perfil…');

          const profilePageUrl = `${env.WATTPAD_BASE_URL}/user/${encodeURIComponent(identity.username)}`;
          const profilePath = new URL(profilePageUrl).pathname.replace(/\/$/, '');
          if (new URL(candidate.url()).pathname.replace(/\/$/, '') !== profilePath) {
            progress('Inicializando automaticamente el perfil de Wattpad...');
            await candidate.goto(profilePageUrl, {
              waitUntil: 'domcontentloaded',
              timeout: Math.max(1_000, Math.min(env.WATTPAD_TIMEOUT_MS, deadline - Date.now())),
            });
          }
          // The authenticated identity was already read from Wattpad before navigation.
          // Some page transitions discard the client-side model; that is not proof the
          // session vanished. Give the profile page time to bootstrap, then corroborate
          // with its authenticated HTTP resources below.
          await this.pause(signal, Math.min(1_500, Math.max(0, deadline - Date.now())));
          if (signal.aborted) return { success: false, reason: 'cancelled', message: 'Inicio de sesion cancelado.' };
          const initializedIdentity = await this.readAuthenticatedIdentity(candidate);
          if (initializedIdentity && (initializedIdentity.userId !== identity.userId || initializedIdentity.username.toLowerCase() !== identity.username.toLowerCase())) {
            return { success: false, reason: 'not-authenticated', message: 'La identidad cambio durante la inicializacion del perfil. No se guardo la sesion.' };
          }
          if (initializedIdentity) identity = initializedIdentity;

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
            userAgent: await candidate.evaluate(() => navigator.userAgent),
            createdAt: now,
            lastVerifiedAt: now,
            verified: false,
          };
          progress('Consultando perfil y biblioteca desde la sesión autenticada del navegador...');
          const profileApiUrl = `${env.WATTPAD_API_BASE_URL}/users/${encodeURIComponent(identity.username)}?fields=id,username,name,description,avatar,numFollowers,numFollowing,numStoriesPublished,verified`;
          const libraryUrl = `${env.WATTPAD_API_BASE_URL}/users/${encodeURIComponent(identity.username)}/library?limit=1`;
          const bootstrap = await candidate.evaluate(async ({ profileUrl, libraryUrl }) => {
            const request = async (url: string) => {
              try {
                const target = new URL(url, location.href);
                if (target.origin !== location.origin) return { ok: false, status: 0, data: null, shape: 'cross-origin' };
                const response = await fetch(target.href, { credentials: 'include', headers: { Accept: 'application/json' } });
                const body = await response.text();
                let data: unknown = null;
                try { data = JSON.parse(body); } catch { /* Do not return or log response text. */ }
                const shape = data ? 'json' : body.trimStart().startsWith('<') ? 'html' : body ? 'non-json' : 'empty';
                return { ok: response.ok, status: response.status, data, shape };
              } catch { return { ok: false, status: 0, data: null, shape: 'network' }; }
            };
            const profile = await request(profileUrl);
            const library = await request(libraryUrl);
            return { profile, library };
          }, { profileUrl: profileApiUrl, libraryUrl });
          const remoteProfile = bootstrap.profile.ok && bootstrap.profile.shape === 'json'
            ? WattpadApiClient.profileFromData(bootstrap.profile.data, identity.username, identity.userId)
            : null;
          if (bootstrap.profile.shape === 'json' && (!remoteProfile || remoteProfile.id !== identity.userId || remoteProfile.username.toLowerCase() !== identity.username.toLowerCase())) {
            progress(`La consulta de perfil no se validó (HTTP ${bootstrap.profile.status}; ${bootstrap.profile.shape}).`);
            return { success: false, reason: 'profile-unavailable', message: 'Wattpad confirmó la identidad en el navegador, pero no se pudo validar el perfil mediante una solicitud. No se guardó la sesión.' };
          }
          if (!remoteProfile) progress('El perfil API no estuvo disponible; se usarán solo los campos del modelo autenticado de Wattpad.');
          const libraryData = bootstrap.library.data as { stories?: unknown } | null;
          const serviceStatus = bootstrap.library.ok && bootstrap.library.shape === 'json' && Array.isArray(libraryData?.stories)
            ? 'connected' : bootstrap.library.status === 401 ? 'expired' : 'offline';
          if (serviceStatus === 'expired') {
            progress(`El perfil coincide, pero biblioteca no se validó (HTTP ${bootstrap.library.status}; ${bootstrap.library.shape}).`);
            return { success: false, reason: serviceStatus === 'expired' ? 'not-authenticated' : 'profile-unavailable', message: serviceStatus === 'expired'
              ? 'Wattpad rechazó la sesión al consultar un recurso de cuenta. No se guardó.'
              : 'El perfil respondió, pero no se pudo verificar un recurso autenticado de la cuenta. No se guardó la sesión.' };
          }
          if (serviceStatus === 'offline') {
            progress(`Identidad real confirmada; biblioteca no está disponible por esta ruta (HTTP ${bootstrap.library.status}; ${bootstrap.library.shape}).`);
          }
          const profile = remoteProfile || {
            id: identity.userId, username: identity.username, displayName: identity.displayName,
            avatarUrl: identity.avatarUrl, description: identity.description,
            followers: identity.followers, following: identity.following, publishedStories: identity.publishedStories,
            profileUrl: `${env.WATTPAD_BASE_URL}/user/${encodeURIComponent(identity.username)}`,
            fetchedAt: new Date().toISOString(),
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
          progress('Perfil e identidad verificados. Guardando la sesión protegida...');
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
