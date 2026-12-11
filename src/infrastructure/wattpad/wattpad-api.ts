import { SearchFilters, SearchResultItem } from '../../shared/types/search.types';
import { UserSession, WattpadUserProfile } from '../../shared/types/auth.types';
import { LibraryItem } from '../../shared/types/library.types';
import { InboxConversation, UserNotification } from '../../shared/types/inbox.types';
import { env } from '../../shared/config/env.config';
import { StoryMetadata } from '../../shared/types/story.types';

/**
 * Cliente HTTP para consultar APIs oficiales de Wattpad
 */
export class WattpadApiClient {
  private static userAgent = env.WATTPAD_USER_AGENT;

  public static async getPublishedStories(session: UserSession): Promise<StoryMetadata[] | null> {
    try {
      const fields = 'stories(id,title,description,cover,modifyDate,createDate,numParts,readCount,voteCount,commentCount,completed,user(name,username),categories,tags)';
      const url = `${env.WATTPAD_API_BASE_URL}/users/${encodeURIComponent(session.username)}/stories/published?limit=100&fields=${fields}`;
      const res = await fetch(url, { headers: this.getHeaders(session), signal: AbortSignal.timeout(env.WATTPAD_TIMEOUT_MS) });
      if (!res.ok) return null;
      const body = await res.json() as any;
      if (!Array.isArray(body.stories)) return null;
      return body.stories.map((s: any): StoryMetadata => ({
        id: String(s.id), wattpadId: String(s.id), title: s.title || 'Sin título', description: s.description || '',
        language: 'es', genre: Array.isArray(s.categories) && s.categories.length ? String(s.categories[0]) : 'General',
        tags: Array.isArray(s.tags) ? s.tags : [], coverUrl: s.cover, status: 'published',
        wattpadUrl: `${env.WATTPAD_BASE_URL}/story/${s.id}`, authorUsername: s.user?.username || session.username,
        authorDisplayName: s.user?.name || session.displayName, totalChapters: Number(s.numParts || 0), totalWords: 0,
        reads: Number(s.readCount || 0), votes: Number(s.voteCount || 0), comments: Number(s.commentCount || 0),
        createdAt: s.createDate || new Date().toISOString(), updatedAt: s.modifyDate || new Date().toISOString(),
        syncedAt: new Date().toISOString(), localOnly: false,
      }));
    } catch { return null; }
  }

  /**
   * Construye las cabeceras estándar para peticiones a Wattpad
   */
  private static getHeaders(session?: UserSession | null): Record<string, string> {
    const headers: Record<string, string> = {
      'User-Agent': this.userAgent,
      'Accept': 'application/json, text/plain, */*',
      'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
    };

    if (session?.token) {
      headers['Authorization'] = `token ${session.token}`;
    }

    if (session?.cookies) {
      const cookieStr = Object.entries(session.cookies)
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
      if (cookieStr) {
        headers['Cookie'] = cookieStr;
      }
    }

    return headers;
  }

  /**
   * Valida si una sesión es legítima y activa en Wattpad
   */
  public static async getProfile(username: string, session?: UserSession, identityId?: string): Promise<WattpadUserProfile | null> {
    try {
      const url = `${env.WATTPAD_API_BASE_URL}/users/${encodeURIComponent(username)}?fields=id,username,name,description,avatar,numFollowers,numFollowing,numStoriesPublished,verified`;
      const res = await fetch(url, {
        headers: this.getHeaders(session),
        signal: AbortSignal.timeout(env.WATTPAD_TIMEOUT_MS),
      });
      if (!res.ok) return null;
      const data = await res.json() as any;
      const actualUsername = typeof data.username === 'string' ? data.username : '';
      const remoteId = data.id === undefined || data.id === null ? undefined : String(data.id);
      const id = remoteId || identityId;
      if (!actualUsername || !id) return null;
      if (actualUsername.toLowerCase() !== username.toLowerCase()) return null;
      if (remoteId && identityId && remoteId !== identityId) return null;
      return {
        id: String(id), username: actualUsername,
        displayName: data.name || actualUsername,
        avatarUrl: data.avatar || undefined, description: data.description || undefined,
        followers: Number.isFinite(data.numFollowers) ? data.numFollowers : undefined,
        following: Number.isFinite(data.numFollowing) ? data.numFollowing : undefined,
        publishedStories: Number.isFinite(data.numStoriesPublished) ? data.numStoriesPublished : undefined,
        profileUrl: `${env.WATTPAD_BASE_URL}/user/${encodeURIComponent(actualUsername)}`,
        verified: typeof data.verified === 'boolean' ? data.verified : undefined,
        fetchedAt: new Date().toISOString(),
      };
    } catch {
      return null;
    }
  }

  public static async verifySession(session: UserSession): Promise<'connected' | 'expired' | 'offline'> {
    if (!session.userId || (!session.token && !session.cookies)) return 'expired';
    try {
      // Biblioteca privada ya utilizada por la aplicación. Solo un JSON válido
      // de la cuenta confirma la sesión; el perfil público no se usa como prueba.
      // Wattpad's current v3 route keys this resource by username. The numeric
      // account id returns HTTP 400 and cannot validate the session.
      const url = `${env.WATTPAD_API_BASE_URL}/users/${encodeURIComponent(session.username)}/library?limit=1`;
      const response = await fetch(url, {
        headers: this.getHeaders(session),
        signal: AbortSignal.timeout(env.WATTPAD_TIMEOUT_MS),
      });
      if (response.status === 401) return 'expired';
      if (response.status === 403) return 'offline';
      if (!response.ok) return 'offline';
      const body = await response.json() as { stories?: unknown };
      return Array.isArray(body.stories) ? 'connected' : 'offline';
    } catch {
      return 'offline';
    }
  }

  /**
   * Busca novelas en Wattpad utilizando la API oficial de búsqueda
   */
  public static async searchStories(filters: SearchFilters): Promise<SearchResultItem[]> {
    try {
      const query = encodeURIComponent(filters.query.trim());
      let url = `${env.WATTPAD_API_BASE_URL}/stories?query=${query}&limit=20&fields=stories(id,title,voteCount,readCount,commentCount,description,completed,cover,user(name,username,avatar),parts(id,title),tags,categories,lastPublishedPart,modifyDate)`;

      if (filters.mature) {
        url += '&mature=1';
      }

      const res = await fetch(url, {
        headers: this.getHeaders(),
        signal: AbortSignal.timeout(env.WATTPAD_TIMEOUT_MS),
      });

      if (!res.ok) {
        return [];
      }

      const data = await res.json();
      const storiesRaw = data.stories || [];

      return storiesRaw.map((s: any): SearchResultItem => {
        const isCompleted = Boolean(s.completed);
        return {
          id: String(s.id),
          title: s.title || 'Sin título',
          authorUsername: s.user?.username || 'desconocido',
          authorName: s.user?.name || s.user?.username || 'Autor',
          description: s.description || 'Sin descripción disponible.',
          coverUrl: s.cover,
          genre: Array.isArray(s.categories) && s.categories.length > 0 ? s.categories[0] : 'General',
          status: isCompleted ? 'completed' : 'ongoing',
          statusLabel: isCompleted ? 'Completa' : 'En curso',
          chaptersCount: Array.isArray(s.parts) ? s.parts.length : 0,
          reads: Number(s.readCount || 0),
          votes: Number(s.voteCount || 0),
          tags: Array.isArray(s.tags) ? s.tags : [],
          lastUpdated: s.modifyDate || s.lastPublishedPart?.modifyDate || new Date().toISOString(),
          wattpadUrl: `${env.WATTPAD_BASE_URL}/story/${s.id}`,
        };
      });
    } catch {
      return [];
    }
  }

  /**
   * Obtiene la biblioteca del usuario autenticado
   */
  public static async getLibrary(session: UserSession): Promise<LibraryItem[]> {
    if (!session || (!session.token && !session.cookies)) return [];
    try {
      const url = `${env.WATTPAD_API_BASE_URL}/users/${encodeURIComponent(session.username)}/library?limit=30&fields=stories(id,title,description,cover,user(name,username),parts(id,title),modifyDate,categories)`;
      const res = await fetch(url, {
        headers: this.getHeaders(session),
        signal: AbortSignal.timeout(env.WATTPAD_TIMEOUT_MS),
      });

      if (!res.ok) return [];

      const data = await res.json();
      const list = data.stories || [];

      return list.map((s: any): LibraryItem => ({
        storyId: String(s.id),
        title: s.title,
        authorUsername: s.user?.username || '',
        authorDisplayName: s.user?.name || s.user?.username || '',
        description: s.description || '',
        coverUrl: s.cover,
        genre: Array.isArray(s.categories) && s.categories.length > 0 ? s.categories[0] : 'General',
        chaptersCount: Array.isArray(s.parts) ? s.parts.length : 0,
        lastUpdated: s.modifyDate || new Date().toISOString(),
        wattpadUrl: `${env.WATTPAD_BASE_URL}/story/${s.id}`,
        addedAt: new Date().toISOString(),
      }));
    } catch {
      return [];
    }
  }

  /**
   * Obtiene las conversaciones del buzón
   */
  public static async getInbox(session: UserSession): Promise<InboxConversation[]> {
    if (!session || (!session.token && !session.cookies)) return [];
    try {
      const url = `${env.WATTPAD_API_BASE_URL}/inbox?limit=20`;
      const res = await fetch(url, {
        headers: this.getHeaders(session),
        signal: AbortSignal.timeout(env.WATTPAD_TIMEOUT_MS),
      });

      if (!res.ok) return [];

      const data = await res.json();
      const convs = data.conversations || [];

      return convs.map((c: any): InboxConversation => ({
        id: String(c.id),
        withUsername: c.user?.username || '',
        withDisplayName: c.user?.name || c.user?.username || '',
        withAvatar: c.user?.avatar,
        lastMessageSnippet: c.last_message?.text || c.snippet || '',
        lastMessageDate: c.last_message?.create_date || '',
        unread: Boolean(c.unread),
        unreadCount: c.unread_count || 0,
      }));
    } catch {
      return [];
    }
  }

  /**
   * Obtiene notificaciones de la cuenta
   */
  public static async getNotifications(session: UserSession): Promise<UserNotification[]> {
    if (!session || (!session.token && !session.cookies)) return [];
    try {
      const url = `${env.WATTPAD_API_BASE_URL}/notifications?limit=20`;
      const res = await fetch(url, {
        headers: this.getHeaders(session),
        signal: AbortSignal.timeout(env.WATTPAD_TIMEOUT_MS),
      });

      if (!res.ok) return [];

      const data = await res.json();
      const notifs = (data.notifications || []).filter((n: any) => n && n.id != null && n.title && n.type);

      return notifs.map((n: any): UserNotification => ({
        id: String(n.id),
        type: n.type,
        title: n.title,
        message: n.message || n.text || '',
        createdAt: n.create_date || '',
        read: Boolean(n.read),
        targetUrl: n.target_url,
      }));
    } catch {
      return [];
    }
  }
}
