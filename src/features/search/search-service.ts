import { SearchFilters, SearchResultItem, languageIdFor } from '../../shared/types/search.types';
import { WattpadApiClient } from '../../infrastructure/wattpad/wattpad-api';
import { SessionManager } from '../../auth/session/session-manager';
import { ApiResult } from '../../shared/types/api-result.types';
import { metrics } from '../../infrastructure/observability/metrics-service';

export class SearchService {
  private static recentSearches: string[] = [];

  public static async search(
    filters: SearchFilters,
    offset = 0,
    options: { signal?: AbortSignal } = {},
  ): Promise<ApiResult<SearchResultItem[]>> {
    const startedPerf = performance.now();
    if (filters.query && !this.recentSearches.includes(filters.query)) {
      this.recentSearches.unshift(filters.query);
      if (this.recentSearches.length > 5) this.recentSearches.pop();
    }
    const result = await WattpadApiClient.searchStoriesResult(filters, SessionManager.getSession(), offset, options);
    // Métricas de búsqueda sin texto de consulta ni datos privados.
    metrics.recordUx({
      category: 'search',
      name: 'searchStories',
      durationMs: performance.now() - startedPerf,
      extra: {
        offset,
        success: result.success,
        resultCount: result.success ? result.data.length : 0,
        hasMore: result.success ? Boolean(result.pagination?.hasMore) : false,
        languageId: languageIdFor(filters.language) ?? 0,
        localTags: (filters.tags || []).length,
        localThresholds: Boolean(filters.minReads || filters.minVotes || filters.minChapters || filters.updatedAfter),
        localGenre: Boolean(filters.genre && filters.genre !== 'Todos'),
        localStatus: filters.status !== 'all',
        localSort: filters.sort !== 'relevance',
      },
    });
    return result;
  }

  public static getRecentSearches(): string[] {
    return this.recentSearches;
  }
}
