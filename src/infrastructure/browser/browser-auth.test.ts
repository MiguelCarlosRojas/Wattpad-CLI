import { describe, expect, it } from 'bun:test';
import { normalizeBrowserIdentity } from './browser-auth';

describe('Wattpad browser identity', () => {
  it('accepts only an authenticated first-party user model with a real id and username', () => {
    expect(normalizeBrowserIdentity({
      authenticated: true,
      id: 123456,
      externalId: 'external-123456',
      username: 'ReaderName',
      displayName: 'Reader Name',
      avatar: 'https://img.wattpad.com/useravatar/ReaderName.jpg',
    })).toEqual({
      userId: '123456',
      username: 'ReaderName',
      displayName: 'Reader Name',
      avatarUrl: 'https://img.wattpad.com/useravatar/ReaderName.jpg',
    });
  });

  it('rejects anonymous pages, missing identities and placeholder users', () => {
    expect(normalizeBrowserIdentity({ authenticated: false, id: 1, username: 'reader' })).toBeNull();
    expect(normalizeBrowserIdentity({ authenticated: true, username: 'reader' })).toBeNull();
    expect(normalizeBrowserIdentity({ authenticated: true, id: 1, username: 'wattpad_user' })).toBeNull();
  });
});
