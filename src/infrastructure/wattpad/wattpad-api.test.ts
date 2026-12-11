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
