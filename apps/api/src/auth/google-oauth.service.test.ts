import 'reflect-metadata';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

describe('GoogleOAuthService', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    delete process.env.GOOGLE_OAUTH_CLIENT_ID;
    delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    delete process.env.GOOGLE_OAUTH_REDIRECT_URI;
  });

  it('isConfigured returns false when env vars are missing', async () => {
    delete process.env.GOOGLE_OAUTH_CLIENT_ID;
    delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    delete process.env.GOOGLE_OAUTH_REDIRECT_URI;

    const { GoogleOAuthService } = await import('@/auth/google-oauth.service');
    const service = new GoogleOAuthService();
    expect(service.isConfigured).toBe(false);
  });

  it('isConfigured returns true when all env vars are present', async () => {
    process.env.GOOGLE_OAUTH_CLIENT_ID = 'client-id';
    process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'client-secret';
    process.env.GOOGLE_OAUTH_REDIRECT_URI = 'http://localhost:3000/api/auth/google/callback';

    const { GoogleOAuthService } = await import('@/auth/google-oauth.service');
    const service = new GoogleOAuthService();
    expect(service.isConfigured).toBe(true);
  });

  it('getAuthUrl returns a string starting with accounts.google.com when configured', async () => {
    process.env.GOOGLE_OAUTH_CLIENT_ID = 'client-id';
    process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'client-secret';
    process.env.GOOGLE_OAUTH_REDIRECT_URI = 'http://localhost:3000/api/auth/google/callback';

    const { GoogleOAuthService } = await import('@/auth/google-oauth.service');
    const service = new GoogleOAuthService();
    const url = service.getAuthUrl();
    expect(url).toContain('accounts.google.com');
    expect(url).toContain('openid');
  });

  it('getAuthUrl throws when not configured', async () => {
    delete process.env.GOOGLE_OAUTH_CLIENT_ID;
    delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    delete process.env.GOOGLE_OAUTH_REDIRECT_URI;

    const { GoogleOAuthService } = await import('@/auth/google-oauth.service');
    const service = new GoogleOAuthService();
    expect(() => service.getAuthUrl()).toThrow('Google OAuth not configured');
  });

  it('exchangeCode throws when not configured', async () => {
    delete process.env.GOOGLE_OAUTH_CLIENT_ID;
    delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    delete process.env.GOOGLE_OAUTH_REDIRECT_URI;

    const { GoogleOAuthService } = await import('@/auth/google-oauth.service');
    const service = new GoogleOAuthService();
    await expect(service.exchangeCode('any-code')).rejects.toThrow('Google OAuth not configured');
  });
});
