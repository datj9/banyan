// Short-lived step-up token (HR-42). After a fresh TOTP re-check, the actor
// gets a kind-tagged JWT carrying the step-up timestamp. Clients send it back
// in the `X-Step-Up` header on sensitive reads so the audit trail can record
// how recently the actor proved a second factor (mfaAgeSec), and a future
// @RequireStepUp guard can hard-gate on freshness.
//
// This is a SEPARATE token kind from the access token: it is bound to one user,
// expires fast, and proves "this person re-authenticated with TOTP at time T".

import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

const TOKEN_KIND = 'step-up' as const;

/** Lifetime of a step-up token. Beyond this, the actor must re-verify TOTP. */
export const STEP_UP_TOKEN_TTL_SECONDS = 300;

export interface StepUpTokenPayload {
  /** The user who proved the second factor. */
  sub: string;
  /** Unix seconds when the step-up was performed (used to derive mfaAgeSec). */
  steppedUpAt: number;
  kind: typeof TOKEN_KIND;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} not set`);
  return value;
}

@Injectable()
export class StepUpTokenService {
  constructor(private readonly jwt: JwtService) {}

  /** Sign a step-up token for a user who just passed a fresh TOTP check. */
  async sign(
    userId: string,
    steppedUpAtSec: number,
  ): Promise<{ token: string; expiresAt: number }> {
    const payload: StepUpTokenPayload = {
      sub: userId,
      steppedUpAt: steppedUpAtSec,
      kind: TOKEN_KIND,
    };
    const token = await this.jwt.signAsync(payload, {
      secret: required('JWT_ACCESS_SECRET'),
      expiresIn: STEP_UP_TOKEN_TTL_SECONDS,
    });
    return { token, expiresAt: steppedUpAtSec + STEP_UP_TOKEN_TTL_SECONDS };
  }

  /**
   * Verify a step-up token. Throws if expired, malformed, or the wrong kind
   * (e.g. an access token replayed here). Returns the decoded payload.
   */
  async verify(token: string): Promise<StepUpTokenPayload> {
    const decoded = await this.jwt.verifyAsync<StepUpTokenPayload & { exp: number }>(token, {
      secret: required('JWT_ACCESS_SECRET'),
    });
    if (decoded.kind !== TOKEN_KIND) {
      throw new Error(`token kind mismatch: expected ${TOKEN_KIND}, got ${String(decoded.kind)}`);
    }
    return decoded;
  }
}
