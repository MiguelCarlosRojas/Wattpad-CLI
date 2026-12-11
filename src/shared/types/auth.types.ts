/**
 * Tipos de datos para autenticación y sesiones
 */

export interface UserSession {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
  token?: string;
  refreshToken?: string;
  cookies?: Record<string, string>;
  createdAt: string;
  expiresAt?: string;
  email?: string;
  verified: boolean;
  profile?: WattpadUserProfile;
  lastVerifiedAt?: string;
}

export interface WattpadUserProfile {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
  description?: string;
  followers?: number;
  following?: number;
  publishedStories?: number;
  profileUrl?: string;
  verified?: boolean;
  fetchedAt: string;
}

export type ConnectionStatus = 'connected' | 'offline' | 'expired' | 'unauthenticated' | 'verifying';

export interface AuthState {
  isAuthenticated: boolean;
  user: UserSession | null;
  lastCheckedAt: string | null;
  statusMessage: string;
}

export type AuthMode = 'welcome' | 'login' | 'register';
