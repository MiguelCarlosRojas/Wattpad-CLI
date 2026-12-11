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
      try {
        const isValid = await WattpadApiClient.verifySession(saved);
        this.status = isValid ? 'connected' : 'offline';
        if (isValid) saved.lastVerifiedAt = new Date().toISOString();
      } catch {
        this.status = 'offline';
      }
      return true;
    }
    this.currentSession = null;
    this.status = 'unauthenticated';
    return false;
  }

  public static getSession(): UserSession | null {
    return this.currentSession;
  }

  public static setSession(session: UserSession): void {
    this.currentSession = session;
    this.status = 'connected';
    LocalStore.saveSession(session);
  }

  public static isAuthenticated(): boolean {
    return this.currentSession !== null && this.currentSession.verified && Boolean(this.currentSession.userId && this.currentSession.username);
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
