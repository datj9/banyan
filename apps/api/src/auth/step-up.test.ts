import { describe, it, expect, beforeEach } from 'vitest';
import { JwtService } from '@nestjs/jwt';
import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { StepUpTokenService, STEP_UP_TOKEN_TTL_SECONDS } from '@/auth/step-up-token';
import { StepUpGuard } from '@/auth/step-up.guard';
import { RequireStepUp, STEP_UP_MAX_AGE_METADATA } from '@/auth/require-step-up.decorator';
import { StepUpContextInterceptor } from '@/auth/step-up-context.interceptor';

const SECRET = 'test-access-secret-for-step-up-suite';

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

function makeCtx(
  req: unknown,
  handler: () => void = () => undefined,
  klass: new () => unknown = class {},
): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => handler,
    getClass: () => klass,
  } as unknown as ExecutionContext;
}

// A class whose `handler` method requires a 300s-fresh step-up. Reused across
// the guard tests so the Reflector sees real @RequireStepUp metadata.
class GatedRoute {
  @RequireStepUp(300)
  handler() {}
}

describe('StepUpTokenService', () => {
  let service: StepUpTokenService;

  beforeEach(() => {
    process.env.JWT_ACCESS_SECRET = SECRET;
    service = new StepUpTokenService(new JwtService());
  });

  it('signs a token that verifies back to the same user + timestamp', async () => {
    const at = nowSec();
    const { token, expiresAt } = await service.sign('user-1', at);
    expect(expiresAt).toBe(at + STEP_UP_TOKEN_TTL_SECONDS);
    const payload = await service.verify(token);
    expect(payload.sub).toBe('user-1');
    expect(payload.steppedUpAt).toBe(at);
    expect(payload.kind).toBe('step-up');
  });

  it('rejects a token signed with a different secret', async () => {
    const other = new StepUpTokenService(new JwtService());
    process.env.JWT_ACCESS_SECRET = 'a-totally-different-secret-value';
    const { token } = await other.sign('user-1', nowSec()).catch(() => ({ token: '' }));
    // other minted under the new secret; service still uses SECRET below
    process.env.JWT_ACCESS_SECRET = SECRET;
    await expect(service.verify(token || 'garbage')).rejects.toBeDefined();
  });

  it('rejects an access-token-shaped JWT (wrong kind)', async () => {
    const jwt = new JwtService();
    const accessLike = await jwt.signAsync(
      { sub: 'user-1', kind: 'file-download' },
      { secret: SECRET, expiresIn: 60 },
    );
    await expect(service.verify(accessLike)).rejects.toThrow(/kind mismatch/);
  });
});

describe('RequireStepUp decorator', () => {
  it('sets the max-age metadata', () => {
    class Probe {
      @RequireStepUp(120)
      handler() {}
    }
    const meta = Reflect.getMetadata(STEP_UP_MAX_AGE_METADATA, Probe.prototype.handler);
    expect(meta).toBe(120);
  });
});

describe('StepUpGuard', () => {
  let tokens: StepUpTokenService;
  let guard: StepUpGuard;
  const reflector = new Reflector();

  beforeEach(() => {
    process.env.JWT_ACCESS_SECRET = SECRET;
    tokens = new StepUpTokenService(new JwtService());
    guard = new StepUpGuard(reflector, tokens);
  });

  it('allows routes that do not require step-up', async () => {
    const ctx = makeCtx({ user: { id: 'u1' }, headers: {} });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });

  it('allows a fresh, correctly-bound step-up token', async () => {
    const { token } = await tokens.sign('u1', nowSec());
    const ctx = makeCtx(
      { user: { id: 'u1' }, headers: { 'x-step-up': token } },
      GatedRoute.prototype.handler,
    );
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });

  it('403s when the required header is absent', async () => {
    const ctx = makeCtx({ user: { id: 'u1' }, headers: {} }, GatedRoute.prototype.handler);
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('403s when the token belongs to a different user', async () => {
    const { token } = await tokens.sign('someone-else', nowSec());
    const ctx = makeCtx(
      { user: { id: 'u1' }, headers: { 'x-step-up': token } },
      GatedRoute.prototype.handler,
    );
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('403s when the step-up is older than maxAgeSec', async () => {
    const { token } = await tokens.sign('u1', nowSec() - 600); // 10 min ago
    const ctx = makeCtx(
      { user: { id: 'u1' }, headers: { 'x-step-up': token } },
      GatedRoute.prototype.handler,
    );
    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('StepUpContextInterceptor', () => {
  let tokens: StepUpTokenService;
  let interceptor: StepUpContextInterceptor;
  const next = { handle: () => 'OBSERVABLE' as unknown };

  beforeEach(() => {
    process.env.JWT_ACCESS_SECRET = SECRET;
    tokens = new StepUpTokenService(new JwtService());
    interceptor = new StepUpContextInterceptor(tokens);
  });

  it('stamps stepUpAgeSec for a valid, bound token', async () => {
    const { token } = await tokens.sign('u1', nowSec() - 10);
    const req = { user: { id: 'u1' }, headers: { 'x-step-up': token } } as unknown as Request & {
      stepUpAgeSec?: number;
    };
    await interceptor.intercept(makeCtx(req), next as never);
    expect(req.stepUpAgeSec).toBeGreaterThanOrEqual(10);
    expect(req.stepUpAgeSec).toBeLessThan(15);
  });

  it('leaves stepUpAgeSec undefined when no header is present (non-blocking)', async () => {
    const req = { user: { id: 'u1' }, headers: {} } as unknown as Request & {
      stepUpAgeSec?: number;
    };
    const out = await interceptor.intercept(makeCtx(req), next as never);
    expect(req.stepUpAgeSec).toBeUndefined();
    expect(out).toBe('OBSERVABLE');
  });

  it('leaves stepUpAgeSec undefined for another user’s token (non-blocking)', async () => {
    const { token } = await tokens.sign('other', nowSec());
    const req = { user: { id: 'u1' }, headers: { 'x-step-up': token } } as unknown as Request & {
      stepUpAgeSec?: number;
    };
    await interceptor.intercept(makeCtx(req), next as never);
    expect(req.stepUpAgeSec).toBeUndefined();
  });

  it('leaves stepUpAgeSec undefined for a malformed token (non-blocking)', async () => {
    const req = {
      user: { id: 'u1' },
      headers: { 'x-step-up': 'not-a-jwt' },
    } as unknown as Request & { stepUpAgeSec?: number };
    await expect(interceptor.intercept(makeCtx(req), next as never)).resolves.toBeDefined();
    expect(req.stepUpAgeSec).toBeUndefined();
  });
});
