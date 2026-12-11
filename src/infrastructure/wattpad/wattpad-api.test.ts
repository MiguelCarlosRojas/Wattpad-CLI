import { afterEach, describe, expect, it, mock } from 'bun:test';
import { WattpadApiClient } from './wattpad-api';
import type { UserSession } from '../../shared/types/auth.types';

const session: UserSession = {
  userId: '12345',
  username: 'reader-test',
  displayName: 'Reader Test',
  cookies: { session: 'synthetic-cookie' },
  createdAt: new Date(0).toISOString(),
  lastVerifiedAt: new Date(0).toISOString(),
  verified: true,
};

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

describe('Wattpad library routes', () => {
  it('verifies the session through the username-keyed v3 library route', async () => {
    let requestedUrl = '';
    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return Response.json({ stories: [] });
    }) as unknown as typeof fetch;

    expect(await WattpadApiClient.verifySession(session)).toBe('connected');
    expect(requestedUrl).toContain('/users/reader-test/library?limit=1');
  });

  it('loads the library through the same username-keyed route', async () => {
    let requestedUrl = '';
    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return Response.json({ stories: [] });
    }) as unknown as typeof fetch;

    expect(await WattpadApiClient.getLibrary(session)).toEqual([]);
    expect(requestedUrl).toContain('/users/reader-test/library?limit=30');
  });
});

describe('verified published-story route', () => {
  it('uses the live username stories route and rejects a failed response', async () => {
    let requestedUrl = '';
    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return Response.json({ stories: [{ id: 67890, title: 'A publication', numParts: 2, user: { username: 'reader-test' } }] });
    }) as unknown as typeof fetch;
    const result = await WattpadApiClient.getPublishedStoriesResult(session);
    expect(requestedUrl).toContain('/users/reader-test/stories?');
    expect(requestedUrl).not.toContain('/stories/published');
    expect(result.success).toBe(true);
    if (result.success) expect(result.data[0]?.wattpadId).toBe('67890');

    globalThis.fetch = mock(async () => new Response('not found', { status: 404 })) as unknown as typeof fetch;
    const missing = await WattpadApiClient.getPublishedStoriesResult(session);
    expect(missing.success).toBe(false);
    if (!missing.success) expect(missing.status).toBe(404);
  });

  it('paginates publications with limit and offset and reports whether more pages exist', async () => {
    let requestedUrl = '';
    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return Response.json({ stories: [{ id: 123, title: 'Page two' }], total: 200 });
    }) as unknown as typeof fetch;
    const result = await WattpadApiClient.getPublishedStoriesResult(session, 50, 25);
    expect(requestedUrl).toContain('limit=25');
    expect(requestedUrl).toContain('offset=50');
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.pagination?.offset).toBe(50);
      expect(result.pagination?.total).toBe(200);
      expect(result.pagination?.hasMore).toBe(true);
    }
  });
});

describe('library pagination and retired routes', () => {
  it('paginates the library through the verified username route', async () => {
    let requestedUrl = '';
    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return Response.json({ stories: [], total: 100 });
    }) as unknown as typeof fetch;
    const result = await WattpadApiClient.getLibraryResult(session, 30);
    expect(requestedUrl).toContain('/users/reader-test/library?limit=30');
    expect(requestedUrl).toContain('offset=30');
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.pagination?.hasMore).toBe(true);
      expect(result.pagination?.total).toBe(100);
    }
  });

  it('does not expose the retired inbox or notifications endpoints', () => {
    expect('getInboxResult' in WattpadApiClient).toBe(false);
    expect('getNotificationsResult' in WattpadApiClient).toBe(false);
    expect('getInbox' in WattpadApiClient).toBe(false);
    expect('getNotifications' in WattpadApiClient).toBe(false);
  });
});

describe('typed Wattpad API results', () => {
  it('distinguishes an actual empty search from HTTP failures', async () => {
    globalThis.fetch = mock(async () => Response.json({ stories: [] })) as unknown as typeof fetch;
    const empty = await WattpadApiClient.searchStoriesResult({ query: 'new query', genre: 'Todos', status: 'all', language: 'all', sort: 'relevance', mature: false }, session);
    expect(empty.success).toBe(true);
    if (empty.success) expect(empty.data).toEqual([]);

    globalThis.fetch = mock(async () => new Response('forbidden', { status: 403 })) as unknown as typeof fetch;
    const denied = await WattpadApiClient.searchStoriesResult({ query: 'new query', genre: 'Todos', status: 'all', language: 'all', sort: 'relevance', mature: false }, session);
    expect(denied.success).toBe(false);
    if (!denied.success) expect(denied.kind).toBe('forbidden');

    globalThis.fetch = mock(async () => new Response('slow down', { status: 429, headers: { 'retry-after': '60' } })) as unknown as typeof fetch;
    const limited = await WattpadApiClient.searchStoriesResult({ query: 'new query', genre: 'Todos', status: 'all', language: 'all', sort: 'relevance', mature: false }, session);
    expect(limited.success).toBe(false);
    if (!limited.success) {
      expect(limited.kind).toBe('rate-limited');
      expect(limited.retryAfter).toBe('60');
    }
  });

  it('rejects non-JSON and malformed successful responses instead of returning empty data', async () => {
    globalThis.fetch = mock(async () => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch;
    const html = await WattpadApiClient.searchStoriesResult({ query: 'new query', genre: 'Todos', status: 'all', language: 'all', sort: 'relevance', mature: false }, session);
    expect(html.success).toBe(false);
    if (!html.success) expect(html.kind).toBe('unexpected');

    globalThis.fetch = mock(async () => Response.json({ wrong: [] })) as unknown as typeof fetch;
    const malformed = await WattpadApiClient.getLibraryResult(session);
    expect(malformed.success).toBe(false);
    if (!malformed.success) expect(malformed.kind).toBe('unexpected');
  });

  it('requests JSON only so Wattpad does not select its text dump response', async () => {
    let accept = '';
    globalThis.fetch = mock(async (_input: RequestInfo | URL, init?: RequestInit) => {
      accept = new Headers(init?.headers).get('accept') || '';
      return Response.json({ stories: [] });
    }) as unknown as typeof fetch;
    await WattpadApiClient.searchStoriesResult({ query: 'query', genre: 'Todos', status: 'all', language: 'all', sort: 'relevance', mature: false }, session);
    expect(accept).toBe('application/json');
  });

  it('includes offsets when requesting subsequent search pages', async () => {
    let requestedUrl = '';
    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return Response.json({ stories: [] });
    }) as unknown as typeof fetch;
    await WattpadApiClient.searchStoriesResult({ query: 'page query', genre: 'Todos', status: 'all', language: 'all', sort: 'relevance', mature: false }, session, 20);
    expect(requestedUrl).toContain('offset=20');
  });

  it('maps verified story details and chapter metadata from Wattpad JSON', async () => {
    let requested = '';
    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      requested = String(input);
      return Response.json({
        id: 408339322, title: 'Real story', description: 'Description',
        user: { username: 'writer', name: 'Writer' }, categories: [1], tags: ['tag'],
        parts: [{ id: 9001, title: 'Part one', length: 1250, draft: false }],
      });
    }) as unknown as typeof fetch;
    const details = await WattpadApiClient.getStoryDetailsResult('408339322');
    expect(details.success).toBe(true);
    expect(requested).toContain('/stories/408339322?fields=');
    if (details.success) {
      expect(details.data.parts).toHaveLength(1);
      expect(details.data.parts[0]?.id).toBe('9001');
    }
  });

  it('reads chapter text as text and preserves HTTP error categories', async () => {
    globalThis.fetch = mock(async () => new Response('<p>Chapter content</p>', { status: 200, headers: { 'content-type': 'text/plain' } })) as unknown as typeof fetch;
    const chapter = await WattpadApiClient.getChapterTextResult('9001');
    expect(chapter.success).toBe(true);
    if (chapter.success) expect(chapter.data).toBe('<p>Chapter content</p>');

    globalThis.fetch = mock(async () => new Response('locked', { status: 403 })) as unknown as typeof fetch;
    const locked = await WattpadApiClient.getChapterTextResult('9001');
    expect(locked.success).toBe(false);
    if (!locked.success) expect(locked.kind).toBe('forbidden');
  });
});
