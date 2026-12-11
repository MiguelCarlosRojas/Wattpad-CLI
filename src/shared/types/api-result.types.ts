export type ApiErrorKind = 'unauthenticated' | 'expired' | 'forbidden' | 'rate-limited' | 'network' | 'server' | 'http' | 'unexpected';

export type ApiResult<T> =
  | { success: true; data: T; fetchedAt: string; status: number; pagination?: { offset: number; limit: number; total?: number; hasMore: boolean } }
  | { success: false; kind: ApiErrorKind; error: string; status?: number; retryAfter?: string };
