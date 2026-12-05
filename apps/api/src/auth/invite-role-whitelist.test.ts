/**
 * Regression test for security finding H-1 — privilege escalation via /auth/invite.
 *
 * Before the fix, RegisterDto's role @IsIn() whitelist included 'system_admin',
 * so any caller cleared by RolesGuard for /auth/invite (hr, director, system_admin)
 * could POST { role: 'system_admin' } and mint a peer-or-higher account. The
 * controller passes dto.role straight through to AuthService.invite() without
 * re-checking the caller's role, so the DTO whitelist was the only gate.
 *
 * Fix: a dedicated INVITE_ROLES const that excludes 'system_admin'. The initial
 * system_admin is still seeded by src/seed.ts via a direct DB insert, so this
 * does not break bootstrapping. Any future system_admin promotion must go
 * through a dedicated system_admin-only endpoint (out of scope here).
 *
 * This test exercises the real RegisterDto decorators via class-validator —
 * the same code path Nest's global ValidationPipe runs on every request — so
 * any regression that re-adds 'system_admin' to the invite whitelist fails here.
 */

import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RegisterDto } from '@/auth/dto';

function buildPayload(role: string | undefined): Record<string, unknown> {
  const base: Record<string, unknown> = {
    email: 'new.hire@example.com',
    password: 'change_me_8chars',
  };
  if (role !== undefined) base.role = role;
  return base;
}

async function validateInvite(role: string | undefined) {
  const dto = plainToInstance(RegisterDto, buildPayload(role));
  return validate(dto, { whitelist: true, forbidNonWhitelisted: false });
}

describe('RegisterDto (invite payload) — role whitelist (H-1 regression)', () => {
  it('REJECTS role=system_admin so HR/director cannot escalate to peer-or-higher', async () => {
    const errors = await validateInvite('system_admin');
    const roleErrors = errors.filter((e) => e.property === 'role');
    expect(roleErrors).toHaveLength(1);
    expect(roleErrors[0]?.constraints).toBeDefined();
    // class-validator emits `isIn` constraint key on @IsIn() violations.
    expect(Object.keys(roleErrors[0]!.constraints ?? {})).toContain('isIn');
  });

  it.each(['hr', 'director', 'manager', 'employee', 'interviewer'])(
    'ACCEPTS role=%s — regression-of-regression: legitimate invites still work',
    async (role) => {
      const errors = await validateInvite(role);
      const roleErrors = errors.filter((e) => e.property === 'role');
      expect(roleErrors).toHaveLength(0);
    },
  );

  it('ACCEPTS role=undefined — AuthService defaults to employee', async () => {
    const errors = await validateInvite(undefined);
    const roleErrors = errors.filter((e) => e.property === 'role');
    expect(roleErrors).toHaveLength(0);
  });

  it('REJECTS arbitrary unknown roles (sanity)', async () => {
    const errors = await validateInvite('root');
    const roleErrors = errors.filter((e) => e.property === 'role');
    expect(roleErrors).toHaveLength(1);
  });
});
