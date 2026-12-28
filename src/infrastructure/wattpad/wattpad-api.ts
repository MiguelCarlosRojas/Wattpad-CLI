import { SearchFilters, SearchResultItem, languageIdFor } from '../../shared/types/search.types';
import { UserSession, WattpadUserProfile } from '../../shared/types/auth.types';
import { LibraryItem } from '../../shared/types/library.types';
import { env } from '../../shared/config/env.config';
import { StoryMetadata, WattpadStoryDetails } from '../../shared/types/story.types';
import { ApiErrorKind, ApiResult } from '../../shared/types/api-result.types';
import { metrics } from '../observability/metrics-service';

function operationCategory(operation: string): string {
  if (operation.startsWith('search')) return 'search';
  if (operation.startsWith('library')) return 'library';
  if (operation.startsWith('story-details')) return 'story-detail';
  if (operation.startsWith('published')) return 'stories';
  if (operation.startsWith('chapter')) return 'chapter';
  if (operation.startsWith('profile')) return 'profile';
  if (operation.startsWith('verify')) return 'auth';
  return 'wattpad-api';
}

function classifyHttpError(status: number): ApiErrorKind {
  return status === 401 ? 'expired' : status === 403 ? 'forbidden' : status === 429 ? 'rate-limited' : status >= 500 ? 'server' : 'http';
}

function outcomeForStatus(status: number): 'rate-limited' | 'http-error' {
  return status === 429 ? 'rate-limited' : 'http-error';
}

/**
 * Cliente HTTP para consultar APIs oficiales de Wattpad.
 *
 * Todas las solicitudes registran métricas observables desde el cliente
 * (duración, código HTTP, bytes y resultado) sin guardar URLs con consultas,
 * tokens ni cookies.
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

  private static recordApiSample(input: {
    operation: string;
    status?: number;
    startedAt: string;
    startedPerf: number;
    outcome: 'ok' | 'http-error' | 'timeout' | 'network-error' | 'invalid-response' | 'rate-limited' | 'cancelled';
    bytes?: number;
    attempts?: number;
    retries?: number;
  }): void {
    metrics.recordApi({
      operation: input.operation,
      category: operationCategory(input.operation),
      method: 'GET',
      status: input.status,
      durationMs: performance.now() - input.startedPerf,
      startedAt: input.startedAt,
      finishedAt: new Date().toISOString(),
      outcome: input.outcome,
      bytes: input.bytes || 0,
      attempts: input.attempts ?? 1,
      retries: input.retries ?? 0,
    });
  }

  private static async requestJson<T>(
    operation: string,
    url: string,
    session?: UserSession | null,
    signal?: AbortSignal,
  ): Promise<ApiResult<T>> {
    const startedPerf = performance.now();
    const startedAt = new Date().toISOString();
    const timeoutSignal = AbortSignal.timeout(env.WATTPAD_TIMEOUT_MS);
    const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    try {
      const response = await fetch(url, { headers: this.getHeaders(session), signal: combined });
      if (!response.ok) {
        const status = response.status;
        const kind = classifyHttpError(status);
        const message = `Wattpad respondió HTTP ${status}.`;
        this.recordApiSample({ operation, status, startedAt, startedPerf, outcome: outcomeForStatus(status) });
        metrics.recordError({
          module: 'wattpad-api', operation, level: 'ERROR', message, code: status, errorType: kind,
          context: { status, outcome: outcomeForStatus(status) },
        });
        // Log only operation metadata; never log URL query strings or credentials.
        console.error(`[Wattpad ${operation}] status=${status} durationMs=${Math.round(performance.now() - startedPerf)}`);
        return { success: false, kind, error: message, status, retryAfter: response.headers.get('retry-after') || undefined };
      }
      const type = response.headers.get('content-type') || '';
      if (!type.toLowerCase().includes('json')) {
        const message = 'Wattpad respondió con un formato inesperado.';
        this.recordApiSample({ operation, status: response.status, startedAt, startedPerf, outcome: 'invalid-response' });
        metrics.recordError({
          module: 'wattpad-api', operation, level: 'ERROR', message, code: response.status, errorType: 'unexpected-content-type',
          context: { status: response.status, contentType: type },
        });
        console.error(`[Wattpad ${operation}] unexpected-content-type durationMs=${Math.round(performance.now() - startedPerf)}`);
        return { success: false, kind: 'unexpected', error: message, status: response.status };
      }
      const text = await response.text();
      const bytes = Buffer.byteLength(text, 'utf8');
      try {
        const parsed = JSON.parse(text) as T;
        this.recordApiSample({ operation, status: response.status, startedAt, startedPerf, outcome: 'ok', bytes });
        return { success: true, data: parsed, fetchedAt: new Date().toISOString(), status: response.status };
      } catch {
        const message = 'Wattpad devolvió una respuesta JSON no válida.';
        this.recordApiSample({ operation, status: response.status, startedAt, startedPerf, outcome: 'invalid-response', bytes });
        metrics.recordError({
          module: 'wattpad-api', operation, level: 'ERROR', message, code: response.status, errorType: 'invalid-json',
          context: { status: response.status, bytes },
        });
        return { success: false, kind: 'unexpected', error: message, status: response.status };
      }
    } catch (error) {
      const aborted = signal?.aborted === true || (error instanceof Error && error.name === 'AbortError');
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      const outcome = aborted ? 'cancelled' : timedOut ? 'timeout' : 'network-error';
      const message = aborted
        ? 'La solicitud a Wattpad fue cancelada.'
        : timedOut
          ? 'La solicitud a Wattpad excedió el tiempo de espera.'
          : 'No se pudo conectar con Wattpad.';
      this.recordApiSample({ operation, startedAt, startedPerf, outcome });
      if (!aborted) {
        metrics.recordError({
          module: 'wattpad-api', operation, level: 'ERROR', message, errorType: timedOut ? 'timeout' : 'network-error',
          context: { outcome },
        });
      }
      console.error(`[Wattpad ${operation}] ${outcome} durationMs=${Math.round(performance.now() - startedPerf)}`);
      return { success: false, kind: 'network', error: message };
    }
  }

  public static async searchStoriesResult(
    filters: SearchFilters,
    session?: UserSession | null,
    offset = 0,
    options: { signal?: AbortSignal } = {},
  ): Promise<ApiResult<SearchResultItem[]>> {
    if (!Number.isInteger(offset) || offset < 0) return { success: false, kind: 'unexpected', error: 'El desplazamiento de búsqueda no es válido.' };
    const query = encodeURIComponent(filters.query.trim());
    const fields = 'stories(id,title,voteCount,readCount,commentCount,description,completed,cover,user(name,username,avatar),parts(id,title),tags,categories,lastPublishedPart,modifyDate,language)';
    const languageId = languageIdFor(filters.language);
    const languageParam = languageId ? `&language=${languageId}` : '';
    const url = `${env.WATTPAD_API_BASE_URL}/stories?query=${query}&offset=${offset}&limit=20&fields=${fields}${languageParam}${filters.mature ? '&mature=1' : ''}`;
    const result = await this.requestJson<{ stories?: unknown; total?: number }>('search', url, session, options.signal);
    if (!result.success) return result;
    if (!Array.isArray(result.data.stories)) {
      return { success: false, kind: 'unexpected', error: 'Wattpad devolvió una estructura de búsqueda inesperada.', status: result.status };
    }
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
        tags: Array.isArray(raw.tags) ? raw.tags.filter((tag: unknown): tag is string => typeof tag === 'string') : [],
        language: typeof raw.language?.name === 'string' ? raw.language.name : undefined,
        lastUpdated: raw.modifyDate || raw.lastPublishedPart?.modifyDate || '',
        wattpadUrl: `${env.WATTPAD_BASE_URL}/story/${encodeURIComponent(id)}`,
      };
    });

    // Los siguientes filtros no están confirmados como parámetros del servidor
    // de Wattpad: se aplican solo a la página recibida y la interfaz lo indica.
    const tags = (filters.tags || []).map((tag) => tag.trim().toLowerCase()).filter(Boolean);
    if (filters.genre && filters.genre !== 'Todos') {
      const genre = filters.genre.toLocaleLowerCase();
      stories = stories.filter((item) => item.genre.toLocaleLowerCase() === genre || item.tags.some((tag) => tag.toLocaleLowerCase() === genre));
    }
    if (filters.status === 'ongoing' || filters.status === 'completed') {
      stories = stories.filter((item) => item.status === filters.status);
    }
    if (tags.length > 0) {
      stories = stories.filter((item) => tags.every((tag) =>
        item.tags.some((own) => own.toLowerCase() === tag) ||
        item.title.toLowerCase().includes(tag) ||
        item.description.toLowerCase().includes(tag),
      ));
    }
    if (typeof filters.minReads === 'number' && Number.isFinite(filters.minReads) && filters.minReads > 0) {
      stories = stories.filter((item) => item.reads >= filters.minReads!);
    }
    if (typeof filters.minVotes === 'number' && Number.isFinite(filters.minVotes) && filters.minVotes > 0) {
      stories = stories.filter((item) => item.votes >= filters.minVotes!);
    }
    if (typeof filters.minChapters === 'number' && Number.isFinite(filters.minChapters) && filters.minChapters > 0) {
      stories = stories.filter((item) => item.chaptersCount >= filters.minChapters!);
    }
    if (filters.updatedAfter) {
      const cutoff = Date.parse(filters.updatedAfter);
      if (Number.isFinite(cutoff)) {
        stories = stories.filter((item) => {
          const ts = Date.parse(item.lastUpdated);
          return Number.isFinite(ts) && ts >= cutoff;
        });
      }
    }
    if (filters.sort === 'popular') stories.sort((a, b) => b.reads - a.reads);
    else if (filters.sort === 'recent') stories.sort((a, b) => Date.parse(b.lastUpdated) - Date.parse(a.lastUpdated));
    const total = Number.isFinite(result.data.total) ? result.data.total : undefined;
    return {
      success: true, data: stories, fetchedAt: result.fetchedAt, status: result.status,
      pagination: { offset, limit: 20, total, hasMore: total === undefined ? result.data.stories.length >= 20 : offset + 20 < total },
    };
  }

  public static async getLibraryResult(session: UserSession, offset = 0, limit = 30): Promise<ApiResult<LibraryItem[]>> {
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1) {
      return { success: false, kind: 'unexpected', error: 'La paginación de la biblioteca no es válida.' };
    }
    const fields = 'stories(id,title,description,cover,user(name,username),parts(id,title),modifyDate,categories)';
    const url = `${env.WATTPAD_API_BASE_URL}/users/${encodeURIComponent(session.username)}/library?limit=${limit}&offset=${offset}&fields=${fields}`;
    const result = await this.requestJson<{ stories?: unknown; total?: number }>('library', url, session);
    if (!result.success) return result;
    if (!Array.isArray(result.data.stories)) {
      metrics.recordError({ module: 'wattpad-api', operation: 'library', level: 'ERROR', message: 'Wattpad devolvió una estructura de biblioteca inesperada.', errorType: 'invalid-structure', code: result.status });
      return { success: false, kind: 'unexpected', error: 'Wattpad devolvió una estructura de biblioteca inesperada.', status: result.status };
    }
    const items = result.data.stories.map((s: any): LibraryItem => ({
      storyId: String(s.id), title: s.title || '', authorUsername: s.user?.username || '',
      authorDisplayName: s.user?.name || s.user?.username || '', description: s.description || '', coverUrl: s.cover,
      genre: this.categoryLabel(s.categories),
      chaptersCount: Array.isArray(s.parts) ? s.parts.length : 0, lastUpdated: s.modifyDate || '',
      wattpadUrl: `${env.WATTPAD_BASE_URL}/story/${encodeURIComponent(String(s.id))}`, addedAt: result.fetchedAt,
    }));
    const total = Number.isFinite(result.data.total) ? result.data.total : undefined;
    return {
      success: true, data: items, fetchedAt: result.fetchedAt, status: result.status,
      pagination: { offset, limit, total, hasMore: total === undefined ? items.length >= limit : offset + limit < total },
    };
  }

  public static async getStoryDetailsResult(storyId: string, session?: UserSession | null): Promise<ApiResult<WattpadStoryDetails>> {
    if (!/^\d+$/.test(storyId)) return { success: false, kind: 'unexpected', error: 'El identificador de Wattpad no es válido.' };
    const fields = 'id,title,description,cover,user(name,username,avatar),parts(id,title,url,modifyDate,createDate,length,draft,readCount,voteCount,commentCount),categories,tags,readCount,voteCount,commentCount,completed,mature';
    const url = `${env.WATTPAD_API_BASE_URL}/stories/${encodeURIComponent(storyId)}?fields=${fields}`;
    const result = await this.requestJson<Record<string, unknown>>('story-details', url, session);
    if (!result.success) return result;
    const raw = result.data as any;
    if (String(raw.id ?? '') !== storyId || !Array.isArray(raw.parts)) {
      metrics.recordError({ module: 'wattpad-api', operation: 'story-details', level: 'ERROR', message: 'Wattpad devolvió detalles de historia con una estructura inesperada.', errorType: 'invalid-structure', code: result.status });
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
    const startedPerf = performance.now();
    const startedAt = new Date().toISOString();
    try {
      const url = `${env.WATTPAD_BASE_URL}/apiv2/?m=storytext&id=${encodeURIComponent(partId)}&page=${page}`;
      const response = await fetch(url, {
        headers: { ...this.getHeaders(session), Accept: 'text/html' },
        signal: AbortSignal.timeout(env.WATTPAD_TIMEOUT_MS),
      });
      if (!response.ok) {
        const status = response.status;
        const kind = classifyHttpError(status);
        const message = `Wattpad respondió HTTP ${status} al consultar el capítulo.`;
        this.recordApiSample({ operation: 'chapter-text', status, startedAt, startedPerf, outcome: outcomeForStatus(status) });
        metrics.recordError({ module: 'wattpad-api', operation: 'chapter-text', level: 'ERROR', message, code: status, errorType: kind, context: { status } });
        return { success: false, kind, error: message, status, retryAfter: response.headers.get('retry-after') || undefined };
      }
      const text = await response.text();
      this.recordApiSample({ operation: 'chapter-text', status: response.status, startedAt, startedPerf, outcome: 'ok', bytes: Buffer.byteLength(text, 'utf8') });
      return { success: true, data: text, fetchedAt: new Date().toISOString(), status: response.status };
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      const message = timedOut ? 'La consulta del capítulo excedió el tiempo de espera.' : 'No se pudo consultar el capítulo en Wattpad.';
      this.recordApiSample({ operation: 'chapter-text', startedAt, startedPerf, outcome: timedOut ? 'timeout' : 'network-error' });
      metrics.recordError({ module: 'wattpad-api', operation: 'chapter-text', level: 'ERROR', message, errorType: timedOut ? 'timeout' : 'network-error' });
      return { success: false, kind: 'network', error: message };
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
    if (!Array.isArray(result.data.stories)) {
      metrics.recordError({ module: 'wattpad-api', operation: 'published-stories', level: 'ERROR', message: 'Wattpad devolvió una estructura de historias inesperada.', errorType: 'invalid-structure', code: result.status });
      return { success: false, kind: 'unexpected', error: 'Wattpad devolvió una estructura de historias inesperada.', status: result.status };
    }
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
    return {
      success: true, data: stories, fetchedAt: result.fetchedAt, status: result.status,
      pagination: { offset, limit, total, hasMore: total === undefined ? stories.length >= limit : offset + limit < total },
    };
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
    const startedPerf = performance.now();
    const startedAt = new Date().toISOString();
    try {
      const url = `${env.WATTPAD_API_BASE_URL}/users/${encodeURIComponent(username)}?fields=id,username,name,description,avatar,backgroundUrl,numFollowers,numFollowing,numStoriesPublished,verified`;
      const res = await fetch(url, {
        headers: this.getHeaders(session),
        signal: AbortSignal.timeout(env.WATTPAD_TIMEOUT_MS),
      });
      if (!res.ok) {
        this.recordApiSample({ operation: 'profile', status: res.status, startedAt, startedPerf, outcome: outcomeForStatus(res.status) });
        metrics.recordError({ module: 'wattpad-api', operation: 'profile', level: 'ERROR', message: `Wattpad respondió HTTP ${res.status} al consultar el perfil.`, code: res.status, errorType: classifyHttpError(res.status) });
        console.error(`[Wattpad profile] status=${res.status} contentType=${res.headers.get('content-type') || 'unknown'}`);
        return null;
      }
      const raw = await res.text();
      const bytes = Buffer.byteLength(raw, 'utf8');
      let data: any;
      try {
        data = JSON.parse(raw);
      } catch {
        const kind = raw.trimStart().startsWith('<') ? 'html' : raw.length ? 'non-json' : 'empty-body';
        this.recordApiSample({ operation: 'profile', status: res.status, startedAt, startedPerf, outcome: 'invalid-response', bytes });
        metrics.recordError({ module: 'wattpad-api', operation: 'profile', level: 'ERROR', message: 'Wattpad devolvió un perfil con formato no válido.', code: res.status, errorType: 'invalid-body', context: { bodyKind: kind, bytes } });
        console.error(`[Wattpad profile] invalid-body kind=${kind} contentType=${res.headers.get('content-type') || 'unknown'} length=${raw.length}`);
        return null;
      }
      const profile = this.profileFromData(data, username, identityId);
      this.recordApiSample({ operation: 'profile', status: res.status, startedAt, startedPerf, outcome: profile ? 'ok' : 'invalid-response', bytes });
      if (!profile) {
        metrics.recordError({ module: 'wattpad-api', operation: 'profile', level: 'ERROR', message: 'El perfil de Wattpad no superó la validación de identidad.', code: res.status, errorType: 'profile-validation' });
      }
      return profile;
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      const message = timedOut ? 'La consulta del perfil excedió el tiempo de espera.' : 'No se pudo consultar el perfil en Wattpad.';
      this.recordApiSample({ operation: 'profile', startedAt, startedPerf, outcome: timedOut ? 'timeout' : 'network-error' });
      metrics.recordError({ module: 'wattpad-api', operation: 'profile', level: 'ERROR', message, errorType: timedOut ? 'timeout' : 'network-error' });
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
    const startedPerf = performance.now();
    const startedAt = new Date().toISOString();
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
      if (response.status === 401) {
        this.recordApiSample({ operation: 'verify-session', status: 401, startedAt, startedPerf, outcome: 'http-error' });
        return 'expired';
      }
      if (response.status === 403) {
        this.recordApiSample({ operation: 'verify-session', status: 403, startedAt, startedPerf, outcome: 'http-error' });
        return 'offline';
      }
      if (!response.ok) {
        this.recordApiSample({ operation: 'verify-session', status: response.status, startedAt, startedPerf, outcome: outcomeForStatus(response.status) });
        return 'offline';
      }
      const text = await response.text();
      const bytes = Buffer.byteLength(text, 'utf8');
      try {
        const body = JSON.parse(text) as { stories?: unknown };
        const ok = Array.isArray(body.stories);
        this.recordApiSample({ operation: 'verify-session', status: response.status, startedAt, startedPerf, outcome: ok ? 'ok' : 'invalid-response', bytes });
        return ok ? 'connected' : 'offline';
      } catch {
        this.recordApiSample({ operation: 'verify-session', status: response.status, startedAt, startedPerf, outcome: 'invalid-response', bytes });
        return 'offline';
      }
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      this.recordApiSample({ operation: 'verify-session', startedAt, startedPerf, outcome: timedOut ? 'timeout' : 'network-error' });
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
