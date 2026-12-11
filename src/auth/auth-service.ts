import { UserSession } from '../shared/types/auth.types';
import { SessionManager } from './session/session-manager';
import { WattpadApiClient } from '../infrastructure/wattpad/wattpad-api';

export class AuthService {
  /**
   * Inicia sesión utilizando el navegador integrado con Playwright
   */
  public static async loginWithBrowser(): Promise<{ success: boolean; message: string; session?: UserSession }> {
    try {
      const { BrowserAuth } = await import('../infrastructure/browser/browser-auth');
      const session = await BrowserAuth.launchAuthFlow('login');
      if (session && session.verified && session.userId && session.username) {
        SessionManager.setSession(session);
        return {
          success: true,
          message: `Sesión iniciada correctamente como @${session.username}`,
          session,
        };
      }
      return {
        success: false,
        message: 'No se detectó inicio de sesión en el navegador.',
      };
    } catch (err: any) {
      return {
        success: false,
        message: `Error al abrir el navegador: ${err.message}`,
      };
    }
  }

  /**
   * Inicia sesión con token directo de Wattpad
   */
  public static async loginWithToken(token: string, username: string): Promise<{ success: boolean; message: string; session?: UserSession }> {
    const cleanToken = token.trim();
    const cleanUser = username.trim().replace(/^@/, '');

    if (!cleanToken) {
      return { success: false, message: 'El token de sesión no puede estar vacío.' };
    }

    if (!cleanUser) return { success: false, message: 'Introduce el usuario asociado al token.' };
    const profile = await WattpadApiClient.getProfile(cleanUser, {
      userId: '', username: cleanUser, displayName: cleanUser, token: cleanToken,
      createdAt: new Date().toISOString(), verified: false,
    });
    if (!profile) return { success: false, message: 'Wattpad no devolvió un perfil verificable; no se guardó la sesión.' };
    return { success: false, message: 'El perfil público no demuestra que el token pertenezca a esa cuenta. Wattpad no ofrece aquí un endpoint de identidad autenticada verificado; usa el inicio mediante navegador.' };
  }

  /**
   * Registra una nueva cuenta abriendo el registro oficial en Wattpad
   */
  public static async registerWithBrowser(): Promise<{ success: boolean; message: string; session?: UserSession }> {
    try {
      const { BrowserAuth } = await import('../infrastructure/browser/browser-auth');
      const session = await BrowserAuth.launchAuthFlow('register');
      if (session && session.verified && session.userId && session.username) {
        SessionManager.setSession(session);
        return {
          success: true,
          message: `Cuenta registrada e iniciada como @${session.username}`,
          session,
        };
      }
      return {
        success: false,
        message: 'Registro no completado en el navegador.',
      };
    } catch (err: any) {
      return {
        success: false,
        message: `Error en registro: ${err.message}`,
      };
    }
  }

  /**
   * Cierra la sesión activa
   */
  public static logout(): void {
    SessionManager.logout();
  }
}
