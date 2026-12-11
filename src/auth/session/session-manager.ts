import { UserSession, WattpadUserProfile, ConnectionStatus } from '../../shared/types/auth.types';
import { LocalStore } from '../../infrastructure/persistence/local-store';
import { WattpadApiClient } from '../../infrastructure/wattpad/wattpad-api';

/**
 * Administrador del ciclo de vida de la sesión activa
 */
export class SessionManager {
  private static currentSession: UserSession | null = null;
  private static status: ConnectionStatus = 'unauthenticated';

  /**
   * Inicializa la sesión buscando credenciales guardadas en ~/.wattpad
   */
  public static async init(): Promise<boolean> {
    const saved = LocalStore.loadSession();
    const hasRealIdentity = Boolean(
      saved?.userId && saved.username &&
      saved.username.toLowerCase() !== 'wattpad_user' &&
      !saved.userId.startsWith('wp_') &&
      saved.token !== 'session_token'
    );
    if (saved && hasRealIdentity && (saved.token || saved.cookies)) {
      this.status = 'verifying';
      this.currentSession = saved;
      const verification = await WattpadApiClient.verifySession(saved);
      this.status = verification;
      if (verification === 'connected') {
        saved.lastVerifiedAt = new Date().toISOString();
        LocalStore.saveSession(saved);
        return true;
      }
      if (verification === 'expired') {
        saved.verified = false;
        LocalStore.clearSession();
        return false;
      }
      // Un error de red/API conserva la sesión cifrada y los datos locales;
      // no se interpreta como credenciales válidas ni como sesión expirada.
      return saved.verified;
    }
    this.currentSession = null;
    this.status = 'unauthenticated';
    return false;
  }

  public static getSession(): UserSession | null {
    return this.currentSession;
  }

  public static setSession(session: UserSession): void {
    LocalStore.saveSession(session);
    this.currentSession = session;
    this.status = 'connected';
  }

  public static isAuthenticated(): boolean {
    return this.status !== 'expired' && this.currentSession !== null && this.currentSession.verified && Boolean(this.currentSession.userId && this.currentSession.username);
  }

  public static getUsername(): string | null {
    return this.currentSession?.profile?.username || this.currentSession?.username || null;
  }

  public static getProfile(): WattpadUserProfile | null { return this.currentSession?.profile || null; }
  public static getStatus(): ConnectionStatus { return this.status; }

  public static logout(): void {
    this.currentSession = null;
    this.status = 'unauthenticated';
    LocalStore.clearSession();
  }
}
