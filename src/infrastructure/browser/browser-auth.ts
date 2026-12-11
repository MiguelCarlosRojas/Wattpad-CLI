import { chromium, BrowserContext, Page } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { UserSession } from '../../shared/types/auth.types';
import { FileManager } from '../filesystem/file-manager';
import { env } from '../../shared/config/env.config';
import { WattpadApiClient } from '../wattpad/wattpad-api';

/**
 * Servicio de autenticación asistida mediante navegador oficial
 * Utiliza Playwright para interactuar con https://www.wattpad.com/login o /register
 */
export class BrowserAuth {
  private static findBrowserExecutable(): string | undefined {
    if (env.WATTPAD_BROWSER_EXECUTABLE_PATH && fs.existsSync(env.WATTPAD_BROWSER_EXECUTABLE_PATH)) {
      return env.WATTPAD_BROWSER_EXECUTABLE_PATH;
    }

    if (process.platform === 'win32') {
      const candidates = [
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        path.join(os.homedir(), 'AppData\\Local\\Google\\Chrome\\Application\\chrome.exe'),
        path.join(os.homedir(), 'AppData\\Local\\Microsoft\\Edge\\Application\\msedge.exe'),
      ];
      for (const p of candidates) {
        if (fs.existsSync(p)) return p;
      }
    } else if (process.platform === 'darwin') {
      const candidates = [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      ];
      for (const p of candidates) {
        if (fs.existsSync(p)) return p;
      }
    } else {
      const candidates = [
        '/usr/bin/google-chrome',
        '/usr/bin/microsoft-edge',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
      ];
      for (const p of candidates) {
        if (fs.existsSync(p)) return p;
      }
    }
    return undefined;
  }

  /**
   * Abre el navegador para iniciar sesión o registrarse en Wattpad
   */
  public static async launchAuthFlow(mode: 'login' | 'register'): Promise<UserSession | null> {
    const executablePath = this.findBrowserExecutable();
    const profileDir = path.join(FileManager.getAuthDir(), 'browser-profile');
    if (!fs.existsSync(profileDir)) {
      fs.mkdirSync(profileDir, { recursive: true });
    }

    const targetUrl = mode === 'login' ? `${env.WATTPAD_BASE_URL}/login` : `${env.WATTPAD_BASE_URL}/register`;

    try {
      const context: BrowserContext = await chromium.launchPersistentContext(profileDir, {
        executablePath,
        headless: env.WATTPAD_BROWSER_HEADLESS ?? false,
        viewport: { width: 1024, height: 768 },
        args: ['--disable-blink-features=AutomationControlled'],
      });

      const page: Page = context.pages().length > 0 ? context.pages()[0] : await context.newPage();
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });

      // Esperar a que el usuario complete el inicio de sesión o registro
      // Esperamos hasta 180 segundos observando cookies de sesión o navegación a la home autenticada
      const maxWaitMs = 180_000;
      const startTime = Date.now();
      let session: UserSession | null = null;

      while (Date.now() - startTime < maxWaitMs) {
        await new Promise((r) => setTimeout(r, 2000));

        // Verificar cookies de sesión de Wattpad
        const cookies = await context.cookies(['https://www.wattpad.com']);
        const tokenCookie = cookies.find((c) => c.name === 'token' || c.name === 'wp_token');

        // Comprobar si en el localStorage o la ventana hay información del usuario
        let userData: any = null;
        try {
          userData = await page.evaluate(() => {
            const w = window as any;
            if (w.wattpad && w.wattpad.user) {
              return {
                username: w.wattpad.user.username,
                id: w.wattpad.user.id,
                name: w.wattpad.user.name,
                avatar: w.wattpad.user.avatar,
              };
            }
            const href = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/user/"]'))
              .map((a) => a.href).find((url) => /\/user\/[^/?#]+/.test(url));
            const username = href?.match(/\/user\/([^/?#]+)/)?.[1];
            return username ? { username: decodeURIComponent(username) } : null;
          });
        } catch {}

        if (userData?.username && tokenCookie) {
          const cookieMap: Record<string, string> = {};
          cookies.forEach((c) => {
            cookieMap[c.name] = c.value;
          });

          const username = String(userData.username);
          const profile = await WattpadApiClient.getProfile(username, {
            userId: '', username, displayName: username, token: tokenCookie?.value || '',
            cookies: cookieMap, createdAt: new Date().toISOString(), verified: false,
          });
          if (!profile || (userData.id && String(userData.id) !== profile.id)) continue;

          session = {
            userId: profile.id, username: profile.username, displayName: profile.displayName,
            avatarUrl: profile.avatarUrl, token: tokenCookie?.value, cookies: cookieMap,
            createdAt: new Date().toISOString(), lastVerifiedAt: new Date().toISOString(),
            profile, verified: true,
          };
          break;
        }

        // Si la página se cerró
        if (page.isClosed()) {
          break;
        }
      }

      await context.close();
      return session;
    } catch {
      return null;
    }
  }
}
