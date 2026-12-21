import { SearchFilters, SearchResultItem } from '../../shared/types/search.types';
import { UserSession, WattpadUserProfile } from '../../shared/types/auth.types';
import { LibraryItem } from '../../shared/types/library.types';
import { env } from '../../shared/config/env.config';
import { StoryMetadata, WattpadStoryDetails } from '../../shared/types/story.types';
import { ApiErrorKind, ApiResult } from '../../shared/types/api-result.types';

/**
 * Cliente HTTP para consultar APIs oficiales de Wattpad
 */
export class WattpadApiClient {
  private static userAgent = env.WATTPAD_USER_AGENT;

  /**
   * Wattpad devuelve identificadores numéricos de categoría en algunas
   * respuestas. No se traducen a nombres inventados: solo se usa una etiqueta
   * textual cuando la propia respuesta la incluye.
   */
  private static categoryLabel(categories: unknown): string {
    if (!Array.isArray(categories)) return '';
    const label = categories
      .map((category) => String(category))
      .find((category) => category.trim() !== '' && !/^\d+$/.test(category.trim()));
    return label || '';
  }

  private static async requestJson<T>(operation: string, url: string, session?: UserSession | null): Promise<ApiResult<T>> {
    const started = Date.now();
    try {
      const response = await fetch(url, { headers: this.getHeaders(session), signal: AbortSignal.timeout(env.WATTPAD_TIMEOUT_MS) });
      if (!response.ok) {
        const status = response.status;
        const kind: ApiErrorKind = status === 401 ? 'expired' : status === 403 ? 'forbidden' : status === 429 ? 'rate-limited' : status >= 500 ? 'server' : 'http';
        // Log only operation metadata; never log URL query strings or credentials.
        console.error(`[Wattpad ${operation}] status=${status} durationMs=${Date.now() - started}`);
        return { success: false, kind, error: `Wattpad respondió HTTP ${status}.`, status, retryAfter: response.headers.get('retry-after') || undefined };
      }
      const type = response.headers.get('content-type') || '';
      if (!type.toLowerCase().includes('json')) {
        console.error(`[Wattpad ${operation}] unexpected-content-type durationMs=${Date.now() - started}`);
        return { success: false, kind: 'unexpected', error: 'Wattpad respondió con un formato inesperado.', status: response.status };
      }
      return { success: true, data: await response.json() as T, fetchedAt: new Date().toISOString(), status: response.status };
    } catch (error) {
      const message = error instanceof Error && error.name === 'TimeoutError' ? 'La solicitud a Wattpad excedió el tiempo de espera.' : 'No se pudo conectar con Wattpad.';
      console.error(`[Wattpad ${operation}] network-error durationMs=${Date.now() - started}`);
      return { success: false, kind: 'network', error: message };
    }
  }

  public static async searchStoriesResult(filters: SearchFilters, session?: UserSession | null, offset = 0): Promise<ApiResult<SearchResultItem[]>> {
    if (!Number.isInteger(offset) || offset < 0) return { success: false, kind: 'unexpected', error: 'El desplazamiento de búsqueda no es válido.' };
    const query = encodeURIComponent(filters.query.trim());
    const fields = 'stories(id,title,voteCount,readCount,commentCount,description,completed,cover,user(name,username,avatar),parts(id,title),tags,categories,lastPublishedPart,modifyDate)';
    const url = `${env.WATTPAD_API_BASE_URL}/stories?query=${query}&offset=${offset}&limit=20&fields=${fields}${filters.mature ? '&mature=1' : ''}`;
    const result = await this.requestJson<{ stories?: unknown; total?: number }>('search', url, session);
    if (!result.success) return result;
    if (!Array.isArray(result.data.stories)) return { success: false, kind: 'unexpected', error: 'Wattpad devolvió una estructura de búsqueda inesperada.', status: result.status };
    if (filters.language !== 'all') return { success: false, kind: 'unexpected', error: 'El resultado de búsqueda no incluye un campo de idioma verificable; ese filtro no está disponible.' };
    let stories = result.data.stories.map((raw: any): SearchResultItem => {
      const id = String(raw.id);
      const completed = Boolean(raw.completed);
      return {
        id, title: typeof raw.title === 'string' ? raw.title : '(Sin título)',
        authorUsername: raw.user?.username || '', authorName: raw.user?.name || raw.user?.username || '',
        authorAvatarUrl: typeof raw.user?.avatar === 'string' ? raw.user.avatar : undefined,
        description: raw.description || '', coverUrl: raw.cover || undefined,
        genre: this.categoryLabel(raw.categories),
        status: completed ? 'completed' : 'ongoing', statusLabel: completed ? 'Completa' : 'En curso',
        chaptersCount: Array.isArray(raw.parts) ? raw.parts.length : 0,
        reads: Number.isFinite(raw.readCount) ? raw.readCount : 0, votes: Number.isFinite(raw.voteCount) ? raw.voteCount : 0,
        tags: Array.isArray(raw.tags) ? raw.tags : [], lastUpdated: raw.modifyDate || raw.lastPublishedPart?.modifyDate || '',
        wattpadUrl: `${env.WATTPAD_BASE_URL}/story/${encodeURIComponent(id)}`,
      };
    });
    if (filters.genre && filters.genre !== 'Todos') {
      const genre = filters.genre.toLocaleLowerCase();
      stories = stories.filter((item) => item.genre.toLocaleLowerCase() === genre || item.tags.some((tag) => tag.toLocaleLowerCase() === genre));
    }
    if (filters.status !== 'all') stories = stories.filter((item) => item.status === filters.status);
    if (filters.sort === 'popular') stories.sort((a, b) => b.reads - a.reads);
    else if (filters.sort === 'recent') stories.sort((a, b) => Date.parse(b.lastUpdated) - Date.parse(a.lastUpdated));
    const total = Number.isFinite(result.data.total) ? result.data.total : undefined;
    return { success: true, data: stories, fetchedAt: result.fetchedAt, status: result.status,
      pagination: { offset, limit: 20, total, hasMore: total === undefined ? result.data.stories.length >= 20 : offset + 20 < total } };
  }

  public static async getLibraryResult(session: UserSession, offset = 0, limit = 30): Promise<ApiResult<LibraryItem[]>> {
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1) {
      return { success: false, kind: 'unexpected', error: 'La paginación de la biblioteca no es válida.' };
    }
    const fields = 'stories(id,title,description,cover,user(name,username),parts(id,title),modifyDate,categories)';
    const url = `${env.WATTPAD_API_BASE_URL}/users/${encodeURIComponent(session.username)}/library?limit=${limit}&offset=${offset}&fields=${fields}`;
    const result = await this.requestJson<{ stories?: unknown; total?: number }>('library', url, session);
    if (!result.success) return result;
    if (!Array.isArray(result.data.stories)) return { success: false, kind: 'unexpected', error: 'Wattpad devolvió una estructura de biblioteca inesperada.', status: result.status };
    const items = result.data.stories.map((s: any): LibraryItem => ({
      storyId: String(s.id), title: s.title || '', authorUsername: s.user?.username || '',
      authorDisplayName: s.user?.name || s.user?.username || '', description: s.description || '', coverUrl: s.cover,
      genre: this.categoryLabel(s.categories),
      chaptersCount: Array.isArray(s.parts) ? s.parts.length : 0, lastUpdated: s.modifyDate || '',
      wattpadUrl: `${env.WATTPAD_BASE_URL}/story/${encodeURIComponent(String(s.id))}`, addedAt: result.fetchedAt,
    }));
    const total = Number.isFinite(result.data.total) ? result.data.total : undefined;
    return { success: true, data: items, fetchedAt: result.fetchedAt, status: result.status,
      pagination: { offset, limit, total, hasMore: total === undefined ? items.length >= limit : offset + limit < total } };
  }

  public static async getStoryDetailsResult(storyId: string, session?: UserSession | null): Promise<ApiResult<WattpadStoryDetails>> {
    if (!/^\d+$/.test(storyId)) return { success: false, kind: 'unexpected', error: 'El identificador de Wattpad no es válido.' };
    const fields = 'id,title,description,cover,user(name,username,avatar),parts(id,title,url,modifyDate,createDate,length,draft,readCount,voteCount,commentCount),categories,tags,readCount,voteCount,commentCount,completed,mature';
    const url = `${env.WATTPAD_API_BASE_URL}/stories/${encodeURIComponent(storyId)}?fields=${fields}`;
    const result = await this.requestJson<Record<string, unknown>>('story-details', url, session);
    if (!result.success) return result;
    const raw = result.data as any;
    if (String(raw.id ?? '') !== storyId || !Array.isArray(raw.parts)) {
      return { success: false, kind: 'unexpected', error: 'Wattpad devolvió detalles de historia con una estructura inesperada.', status: result.status };
    }
    const data: WattpadStoryDetails = {
      id: storyId, title: typeof raw.title === 'string' ? raw.title : '',
      description: typeof raw.description === 'string' ? raw.description : '',
      coverUrl: typeof raw.cover === 'string' ? raw.cover : undefined,
      authorUsername: typeof raw.user?.username === 'string' ? raw.user.username : '',
      authorDisplayName: typeof raw.user?.name === 'string' ? raw.user.name : '',
      authorAvatarUrl: typeof raw.user?.avatar === 'string' ? raw.user.avatar : undefined,
      categories: Array.isArray(raw.categories) ? raw.categories.map(String) : [],
      tags: Array.isArray(raw.tags) ? raw.tags.filter((tag: unknown): tag is string => typeof tag === 'string') : [],
      completed: typeof raw.completed === 'boolean' ? raw.completed : undefined,
      mature: typeof raw.mature === 'boolean' ? raw.mature : undefined,
      reads: Number.isFinite(raw.readCount) ? raw.readCount : undefined,
      votes: Number.isFinite(raw.voteCount) ? raw.voteCount : undefined,
      comments: Number.isFinite(raw.commentCount) ? raw.commentCount : undefined,
      parts: raw.parts.filter((part: any) => part && (typeof part.id === 'string' || typeof part.id === 'number')).map((part: any) => ({
        id: String(part.id), title: typeof part.title === 'string' ? part.title : '',
        url: typeof part.url === 'string' ? part.url : undefined,
        modifiedAt: typeof part.modifyDate === 'string' ? part.modifyDate : undefined,
        createdAt: typeof part.createDate === 'string' ? part.createDate : undefined,
        length: Number.isFinite(part.length) ? part.length : undefined,
        reads: Number.isFinite(part.readCount) ? part.readCount : undefined,
        votes: Number.isFinite(part.voteCount) ? part.voteCount : undefined,
        comments: Number.isFinite(part.commentCount) ? part.commentCount : undefined,
        draft: typeof part.draft === 'boolean' ? part.draft : undefined,
      })),
      wattpadUrl: `${env.WATTPAD_BASE_URL}/story/${storyId}`,
    };
    return { success: true, data, fetchedAt: result.fetchedAt, status: result.status };
  }

  public static async getChapterTextResult(partId: string, page = 0, session?: UserSession | null): Promise<ApiResult<string>> {
    if (!/^\d+$/.test(partId) || !Number.isInteger(page) || page < 0) {
      return { success: false, kind: 'unexpected', error: 'El identificador o la página del capítulo no son válidos.' };
    }
    try {
      const url = `${env.WATTPAD_BASE_URL}/apiv2/?m=storytext&id=${encodeURIComponent(partId)}&page=${page}`;
      const response = await fetch(url, {
        headers: { ...this.getHeaders(session), Accept: 'text/html' },
        signal: AbortSignal.timeout(env.WATTPAD_TIMEOUT_MS),
      });
      if (!response.ok) {
        const status = response.status;
        const kind: ApiErrorKind = status === 401 ? 'expired' : status === 403 ? 'forbidden' : status === 429 ? 'rate-limited' : status >= 500 ? 'server' : 'http';
        return { success: false, kind, error: `Wattpad respondió HTTP ${status} al consultar el capítulo.`, status, retryAfter: response.headers.get('retry-after') || undefined };
      }
      return { success: true, data: await response.text(), fetchedAt: new Date().toISOString(), status: response.status };
    } catch {
      return { success: false, kind: 'network', error: 'No se pudo consultar el capítulo en Wattpad.' };
    }
  }

  public static async getPublishedStoriesResult(session: UserSession, offset = 0, limit = 50): Promise<ApiResult<StoryMetadata[]>> {
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1) {
      return { success: false, kind: 'unexpected', error: 'La paginación de publicaciones no es válida.' };
    }
    const fields = 'stories(id,title,description,cover,modifyDate,createDate,numParts,readCount,voteCount,commentCount,completed,user(name,username),categories,tags)';
    const url = `${env.WATTPAD_API_BASE_URL}/users/${encodeURIComponent(session.username)}/stories?limit=${limit}&offset=${offset}&fields=${fields}`;
    const result = await this.requestJson<{ stories?: unknown; total?: number }>('published-stories', url, session);
    if (!result.success) return result;
    if (!Array.isArray(result.data.stories)) return { success: false, kind: 'unexpected', error: 'Wattpad devolvió una estructura de historias inesperada.', status: result.status };
    const stories = result.data.stories.map((s: any): StoryMetadata => ({
      id: String(s.id), wattpadId: String(s.id), title: s.title || '(Sin título)', description: s.description || '',
      language: '', genre: this.categoryLabel(s.categories),
      tags: Array.isArray(s.tags) ? s.tags : [], coverUrl: s.cover, status: 'published',
      wattpadUrl: `${env.WATTPAD_BASE_URL}/story/${encodeURIComponent(String(s.id))}`,
      authorUsername: s.user?.username || session.username, authorDisplayName: s.user?.name || session.displayName,
      totalChapters: Number(s.numParts || 0), totalWords: 0, reads: Number(s.readCount || 0),
      votes: Number(s.voteCount || 0), comments: Number(s.commentCount || 0), createdAt: s.createDate || '',
      updatedAt: s.modifyDate || '', syncedAt: result.fetchedAt, localOnly: false,
    }));
    const total = Number.isFinite(result.data.total) ? result.data.total : undefined;
    return { success: true, data: stories, fetchedAt: result.fetchedAt, status: result.status,
      pagination: { offset, limit, total, hasMore: total === undefined ? stories.length >= limit : offset + limit < total } };
  }

  public static async getPublishedStories(session: UserSession): Promise<StoryMetadata[] | null> {
    const result = await this.getPublishedStoriesResult(session);
    return result.success ? result.data : null;
  }

  /**
   * Construye las cabeceras estándar para peticiones a Wattpad
   */
  private static getHeaders(session?: UserSession | null): Record<string, string> {
    const headers: Record<string, string> = {
      'User-Agent': session?.userAgent || this.userAgent,
      'Accept': 'application/json',
      'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
      'Origin': env.WATTPAD_BASE_URL,
      'Referer': session?.profile?.profileUrl || (session?.username
        ? `${env.WATTPAD_BASE_URL}/user/${encodeURIComponent(session.username)}`
        : `${env.WATTPAD_BASE_URL}/`),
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
      const url = `${env.WATTPAD_API_BASE_URL}/users/${encodeURIComponent(username)}?fields=id,username,name,description,avatar,backgroundUrl,numFollowers,numFollowing,numStoriesPublished,verified`;
      const res = await fetch(url, {
        headers: this.getHeaders(session),
        signal: AbortSignal.timeout(env.WATTPAD_TIMEOUT_MS),
      });
      if (!res.ok) {
        console.error(`[Wattpad profile] status=${res.status} contentType=${res.headers.get('content-type') || 'unknown'}`);
        return null;
      }
      const raw = await res.text();
      let data: any;
      try { data = JSON.parse(raw); }
      catch {
        const kind = raw.trimStart().startsWith('<') ? 'html' : raw.length ? 'non-json' : 'empty-body';
        console.error(`[Wattpad profile] invalid-body kind=${kind} contentType=${res.headers.get('content-type') || 'unknown'} length=${raw.length}`);
        return null;
      }
      return this.profileFromData(data, username, identityId);
    } catch (error) {
      console.error(`[Wattpad profile] request-failed error=${error instanceof Error ? error.name : 'unknown'}`);
      return null;
    }
  }

  public static profileFromData(data: unknown, username: string, identityId?: string): WattpadUserProfile | null {
    try {
      if (!data || typeof data !== 'object') return null;
      const profileData = data as any;
      const actualUsername = typeof profileData.username === 'string' ? profileData.username : '';
      const remoteId = profileData.id === undefined || profileData.id === null ? undefined : String(profileData.id);
      const id = remoteId || identityId;
      if (!actualUsername || !id) {
        console.error('[Wattpad profile] response-missing-identity');
        return null;
      }
      if (actualUsername.toLowerCase() !== username.toLowerCase()) {
        console.error('[Wattpad profile] response-username-mismatch');
        return null;
      }
      if (remoteId && identityId && remoteId !== identityId) {
        console.error('[Wattpad profile] response-id-mismatch');
        return null;
      }
      return {
        id: String(id), username: actualUsername,
        displayName: profileData.name || actualUsername,
        avatarUrl: typeof profileData.avatar === 'string' && profileData.avatar ? profileData.avatar : undefined,
        backgroundUrl: typeof profileData.backgroundUrl === 'string' && profileData.backgroundUrl ? profileData.backgroundUrl : undefined,
        description: profileData.description || undefined,
        followers: Number.isFinite(profileData.numFollowers) ? profileData.numFollowers : undefined,
        following: Number.isFinite(profileData.numFollowing) ? profileData.numFollowing : undefined,
        publishedStories: Number.isFinite(profileData.numStoriesPublished) ? profileData.numStoriesPublished : undefined,
        profileUrl: `${env.WATTPAD_BASE_URL}/user/${encodeURIComponent(actualUsername)}`,
        verified: typeof profileData.verified === 'boolean' ? profileData.verified : undefined,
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
  public static async searchStories(filters: SearchFilters, session?: UserSession | null): Promise<SearchResultItem[]> {
    const result = await this.searchStoriesResult(filters, session);
    if (!result.success) throw new Error(result.error);
    return result.data;
  }

  /**
   * Obtiene la biblioteca del usuario autenticado
   */
  public static async getLibrary(session: UserSession): Promise<LibraryItem[]> {
    const result = await this.getLibraryResult(session);
    if (!result.success) throw new Error(result.error);
    return result.data;
  }
}
