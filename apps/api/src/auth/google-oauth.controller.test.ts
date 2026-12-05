import 'reflect-metadata';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';
import { GoogleOAuthController } from '@/auth/google-oauth.controller';

function makeRes() {
  const res = {
    redirect: vi.fn(),
    cookie: vi.fn(),
  };
  return res;
}

function makeReq(overrides: Record<string, unknown> = {}) {
  return {
    ip: '127.0.0.1',
    headers: { 'user-agent': 'test-agent' },
    ...overrides,
  };
}

function makeDb(settingsRows: unknown[] = [], userRows: unknown[] = [], empRows: unknown[] = []) {
  let callCount = 0;
  const responses = [settingsRows, userRows, empRows];

  const db = {
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockImplementation(() => {
            const response = responses[callCount] ?? [];
            callCount++;
            return Promise.resolve(response);
          }),
        }),
        limit: vi.fn().mockImplementation(() => {
          const response = responses[callCount] ?? [];
          callCount++;
          return Promise.resolve(response);
        }),
      }),
    }),
    update: vi.fn().mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue(undefined),
      }),
    }),
  };
  return db;
}

function makeGoogleOAuth(
  overrides: Partial<{
    isConfigured: boolean;
    authUrl: string;
    googleUser: Record<string, string>;
  }> = {},
) {
  return {
    isConfigured: overrides.isConfigured ?? true,
    getAuthUrl: vi
      .fn()
      .mockReturnValue(overrides.authUrl ?? 'https://accounts.google.com/o/oauth2/auth'),
    exchangeCode: vi
      .fn()
      .mockResolvedValue(
        overrides.googleUser ?? {
          email: 'user@example.com',
          googleId: 'gid-123',
          name: 'Test User',
        },
      ),
  };
}

function makeAuthService(
  tokens = { accessToken: 'access-tok', refreshToken: 'refresh-tok', accessExpiresIn: 900 },
) {
  return {
    me: vi.fn().mockResolvedValue({ id: 'user-1', email: 'user@example.com', role: 'employee' }),
    issueTokens: vi.fn().mockResolvedValue(tokens),
  };
}

describe('GoogleOAuthController.redirect', () => {
  it('throws 401 when allowGoogleLogin is false', async () => {
    const db = makeDb([{ allowGoogleLogin: false }]);
    const controller = new GoogleOAuthController(
      makeGoogleOAuth() as never,
      makeAuthService() as never,
      db as never,
    );
    const res = makeRes();
    await expect(controller.redirect(res as never)).rejects.toThrow(UnauthorizedException);
  });

  it('throws 401 when settings row missing', async () => {
    const db = makeDb([]);
    const controller = new GoogleOAuthController(
      makeGoogleOAuth() as never,
      makeAuthService() as never,
      db as never,
    );
    const res = makeRes();
    await expect(controller.redirect(res as never)).rejects.toThrow(UnauthorizedException);
  });

  it('throws 401 when google oauth is not configured', async () => {
    const db = makeDb([{ allowGoogleLogin: true }]);
    const controller = new GoogleOAuthController(
      makeGoogleOAuth({ isConfigured: false }) as never,
      makeAuthService() as never,
      db as never,
    );
    const res = makeRes();
    await expect(controller.redirect(res as never)).rejects.toThrow(UnauthorizedException);
  });

  it('redirects to Google when enabled and configured', async () => {
    const db = makeDb([{ allowGoogleLogin: true }]);
    const controller = new GoogleOAuthController(
      makeGoogleOAuth() as never,
      makeAuthService() as never,
      db as never,
    );
    const res = makeRes();
    await controller.redirect(res as never);
    expect(res.redirect).toHaveBeenCalledWith(expect.stringContaining('accounts.google.com'));
  });
});

describe('GoogleOAuthController.callback', () => {
  beforeEach(() => {
    process.env.WEB_URL = 'http://localhost:5173';
    process.env.JWT_REFRESH_TTL = '7d';
    process.env.NODE_ENV = 'test';
    process.env.GOOGLE_OAUTH_CLIENT_ID = 'test-client-id';
  });

  it('redirects to error when cancelled (no code)', async () => {
    const db = makeDb();
    const controller = new GoogleOAuthController(
      makeGoogleOAuth() as never,
      makeAuthService() as never,
      db as never,
    );
    const res = makeRes();
    await controller.callback('', 'access_denied', makeReq() as never, res as never);
    expect(res.redirect).toHaveBeenCalledWith(
      'http://localhost:5173/login?error=google_auth_cancelled',
    );
  });

  it('redirects to no_account when no user matches', async () => {
    const googleOAuth = makeGoogleOAuth();
    const db = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([]),
          }),
          limit: vi.fn().mockResolvedValue([]),
        }),
      }),
      update: vi.fn(),
    };
    const controller = new GoogleOAuthController(
      googleOAuth as never,
      makeAuthService() as never,
      db as never,
    );
    const res = makeRes();
    await controller.callback('valid-code', '', makeReq() as never, res as never);
    expect(res.redirect).toHaveBeenCalledWith('http://localhost:5173/login?error=no_account');
  });

  it('redirects to account_disabled when employee is inactive', async () => {
    const googleOAuth = makeGoogleOAuth();
    const userRow = {
      id: 'user-1',
      email: 'user@example.com',
      googleId: 'gid-123',
      employeeId: 'emp-1',
    };
    const empRow = { active: false };

    let callCount = 0;
    const db = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockImplementation(() => {
              callCount++;
              if (callCount === 1) return Promise.resolve([userRow]);
              if (callCount === 2) return Promise.resolve([empRow]);
              return Promise.resolve([]);
            }),
          }),
          limit: vi.fn().mockResolvedValue([]),
        }),
      }),
      update: vi.fn(),
    };

    const controller = new GoogleOAuthController(
      googleOAuth as never,
      makeAuthService() as never,
      db as never,
    );
    const res = makeRes();
    await controller.callback('valid-code', '', makeReq() as never, res as never);
    expect(res.redirect).toHaveBeenCalledWith('http://localhost:5173/login?error=account_disabled');
  });

  it('issues tokens and redirects to success on valid login', async () => {
    const googleOAuth = makeGoogleOAuth();
    const userRow = {
      id: 'user-1',
      email: 'user@example.com',
      googleId: 'gid-123',
      employeeId: null,
    };

    let callCount = 0;
    const db = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockImplementation(() => {
              callCount++;
              if (callCount === 1) return Promise.resolve([userRow]);
              return Promise.resolve([]);
            }),
          }),
          limit: vi.fn().mockResolvedValue([]),
        }),
      }),
      update: vi.fn(),
    };

    const authService = makeAuthService({
      accessToken: 'tok-abc',
      refreshToken: 'ref-xyz',
      accessExpiresIn: 900,
    });
    const controller = new GoogleOAuthController(
      googleOAuth as never,
      authService as never,
      db as never,
    );
    const res = makeRes();
    await controller.callback('valid-code', '', makeReq() as never, res as never);
    expect(res.cookie).toHaveBeenCalledWith('hr_rt', 'ref-xyz', expect.any(Object));
    expect(res.redirect).toHaveBeenCalledWith(
      expect.stringContaining('/auth/google/success#token=tok-abc'),
    );
  });

  it('links googleId when user found by email without googleId', async () => {
    const googleOAuth = makeGoogleOAuth({
      googleUser: { email: 'user@example.com', googleId: 'gid-new', name: 'User' },
    });
    const userRowByEmail = {
      id: 'user-1',
      email: 'user@example.com',
      googleId: null,
      employeeId: null,
    };

    let callCount = 0;
    const updateWhere = vi.fn().mockResolvedValue(undefined);
    const db = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockImplementation(() => {
              callCount++;
              if (callCount === 1) return Promise.resolve([]); // not found by googleId
              if (callCount === 2) return Promise.resolve([userRowByEmail]); // found by email
              return Promise.resolve([]);
            }),
          }),
          limit: vi.fn().mockResolvedValue([]),
        }),
      }),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({ where: updateWhere }),
      }),
    };

    const authService = makeAuthService();
    const controller = new GoogleOAuthController(
      googleOAuth as never,
      authService as never,
      db as never,
    );
    const res = makeRes();
    await controller.callback('valid-code', '', makeReq() as never, res as never);
    expect(db.update).toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith(
      expect.stringContaining('/auth/google/success#token='),
    );
  });
});
