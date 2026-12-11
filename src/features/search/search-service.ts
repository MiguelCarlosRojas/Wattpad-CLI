import { SearchFilters, SearchResultItem } from '../../shared/types/search.types';
import { WattpadApiClient } from '../../infrastructure/wattpad/wattpad-api';
import { SessionManager } from '../../auth/session/session-manager';
import { ApiResult } from '../../shared/types/api-result.types';

export class SearchService {
  private static recentSearches: string[] = [];

  public static async search(filters: SearchFilters, offset = 0): Promise<ApiResult<SearchResultItem[]>> {
    if (filters.query && !this.recentSearches.includes(filters.query)) {
      this.recentSearches.unshift(filters.query);
      if (this.recentSearches.length > 5) this.recentSearches.pop();
    }
    return WattpadApiClient.searchStoriesResult(filters, SessionManager.getSession(), offset);
  }

  public static getRecentSearches(): string[] {
    return this.recentSearches;
  }
}
