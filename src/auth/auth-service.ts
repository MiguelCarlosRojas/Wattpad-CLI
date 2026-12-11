import { AuthProgress, BrowserAuthResult, UserSession } from '../shared/types/auth.types';
import { SessionManager } from './session/session-manager';

export class AuthService {
  public static async loginWithBrowser(options: { signal?: AbortSignal; onProgress?: AuthProgress } = {}): Promise<{ success: boolean; message: string; session?: UserSession; reason?: string }> {
    try {
      const { BrowserAuth } = await import('../infrastructure/browser/browser-auth');
      const result: BrowserAuthResult = await BrowserAuth.launchAuthFlow('login', options);
      if (!result.success) return { success: false, reason: result.reason, message: result.message };
      if (!result.session.verified || !result.session.userId || !result.session.username) {
        return { success: false, reason: 'not-authenticated', message: 'Wattpad no confirmó una identidad autenticada; no se guardó la sesión.' };
      }
      SessionManager.setSession(result.session);
      return {
        success: true,
        message: `Autenticación completada correctamente como @${result.session.username}`,
        session: result.session,
      };
    } catch (error) {
      return {
        success: false,
        reason: 'browser-launch-failed',
        message: `No se pudo completar la autenticación: ${error instanceof Error ? error.message : 'error inesperado'}`,
      };
    }
  }

  public static async loginWithToken(token: string, username: string): Promise<{ success: boolean; message: string; session?: UserSession }> {
    const cleanToken = token.trim();
    const cleanUser = username.trim().replace(/^@/, '');
    if (!cleanToken) return { success: false, message: 'El token de sesión no puede estar vacío.' };
    if (!cleanUser) return { success: false, message: 'Introduce el usuario asociado al token.' };

    // A public profile lookup does not validate a credential. Wattpad has no
    // current public identity endpoint documented for arbitrary session tokens.
    void cleanToken;
    return {
      success: false,
      message: 'Wattpad no ofrece un endpoint público documentado para validar este token. No se guardó. Usa el inicio en la ventana oficial.',
    };
  }

  public static async registerWithBrowser(options: { signal?: AbortSignal; onProgress?: AuthProgress } = {}): Promise<{ success: boolean; message: string; session?: UserSession; reason?: string }> {
    try {
      const { BrowserAuth } = await import('../infrastructure/browser/browser-auth');
      const result: BrowserAuthResult = await BrowserAuth.launchAuthFlow('register', options);
      if (!result.success) return { success: false, reason: result.reason, message: result.message };
      if (!result.session.verified || !result.session.userId || !result.session.username) {
        return { success: false, reason: 'not-authenticated', message: 'Wattpad no confirmó la nueva cuenta; no se guardó la sesión.' };
      }
      SessionManager.setSession(result.session);
      return {
        success: true,
        message: `Cuenta registrada e iniciada como @${result.session.username}`,
        session: result.session,
      };
    } catch (error) {
      return {
        success: false,
        reason: 'browser-launch-failed',
        message: `No se pudo completar el registro: ${error instanceof Error ? error.message : 'error inesperado'}`,
      };
    }
  }

  public static logout(): void {
    SessionManager.logout();
  }
}
