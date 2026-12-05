import { SetMetadata } from '@nestjs/common';

/** Reflector metadata key carrying the max acceptable step-up age (seconds). */
export const STEP_UP_MAX_AGE_METADATA = 'stepUpMaxAgeSec';

/**
 * Require a fresh TOTP step-up on a route (HR-42). The caller must present an
 * `X-Step-Up` header whose token was issued within `maxAgeSec` seconds, else
 * StepUpGuard returns 403. Defaults to the token's own 5-minute lifetime.
 *
 * NOT applied to any route yet — the web app has no step-up prompt. Wire this
 * onto full-salary / bulk-export handlers once the frontend flow exists.
 */
export const RequireStepUp = (maxAgeSec = 300) => SetMetadata(STEP_UP_MAX_AGE_METADATA, maxAgeSec);
