import {
  Injectable,
  Inject,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';

import { eq, and, isNull, gt } from 'drizzle-orm';
import { randomBytes, createHash, createHmac } from 'node:crypto';
import * as QRCode from 'qrcode';
import { DB, type Db } from '@/db/db.module';
import {
  users,
  refreshTokens,
  employees,
  employeePayrollProfiles,
  countries,
  userRoles,
} from '@/db/schema';
import { CRYPTO_PROVIDER, type CryptoProvider } from '@/crypto/crypto.port';

// ── Inline TOTP helpers (RFC 6238, HMAC-SHA1, 30s period) ──────────────────
const BASE32_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf: Buffer): string {
  let result = '';
  let bits = 0;
  let val = 0;
  for (let i = 0; i < buf.length; i++) {
    const byte = buf[i] ?? 0;
    val = (val << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += BASE32_CHARS[(val >> bits) & 31];
    }
  }
  if (bits > 0) result += BASE32_CHARS[(val << (5 - bits)) & 31];
  return result;
}

function base32Decode(str: string): Buffer {
  const s = str.toUpperCase().replace(/=/g, '');
  const buf = Buffer.alloc(Math.floor((s.length * 5) / 8));
  let bits = 0;
  let val = 0;
  let idx = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i] ?? '';
    val = (val << 5) | BASE32_CHARS.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      buf[idx++] = (val >> bits) & 255;
    }
  }
  return buf;
}

function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

function totpToken(secret: string, timestampSec?: number): string {
  const t = Math.floor((timestampSec ?? Date.now() / 1000) / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(t));
  const key = base32Decode(secret);
  const hmac = createHmac('sha1', key).update(buf).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0xf;
  const code =
    ((((hmac[offset] ?? 0) & 0x7f) << 24) |
      ((hmac[offset + 1] ?? 0) << 16) |
      ((hmac[offset + 2] ?? 0) << 8) |
      (hmac[offset + 3] ?? 0)) %
    1_000_000;
  return code.toString().padStart(6, '0');
}

function verifyTotpToken(secret: string, token: string, windowSteps = 1): boolean {
  const now = Date.now() / 1000;
  for (let i = -windowSteps; i <= windowSteps; i++) {
    if (totpToken(secret, now + i * 30) === token) return true;
  }
  return false;
}

// ── Employee PII at rest (HR-42) ───────────────────────────────────────────
// Each plaintext employee PII field maps to its encrypted column. The crypto
// 'pii' key domain is used for all of them; a single `piiKeyId` per row tags
// every blob so a later read knows which key decrypts it. Shared here so the
// invite path and every read/write controller stay in sync from one source.
export const EMPLOYEE_PII_FIELDS = {
  dateOfBirth: 'dobEncrypted',
  religion: 'religionEncrypted',
  idCardAddress: 'idCardAddressEncrypted',
  residentialAddress: 'residentialAddressEncrypted',
  bankAccountHolderName: 'bankAccountHolderNameEncrypted',
  bpjsKesehatanNo: 'bpjsKesehatanNoEncrypted',
  bpjsKetenagakerjaanNo: 'bpjsKetenagakerjaanNoEncrypted',
  emergencyContactName: 'emergencyContactNameEncrypted',
  emergencyContactNumber: 'emergencyContactNumberEncrypted',
  emergencyContactRelation: 'emergencyContactRelationEncrypted',
} as const;

export type EmployeePiiPlaintextKey = keyof typeof EMPLOYEE_PII_FIELDS;

/**
 * Parse the non-PII month (1–12) and day (1–31) out of an ISO `YYYY-MM-DD` date
 * of birth. Returns null parts for an unparseable/empty value. The year is
 * deliberately discarded — it's the age-revealing component and stays encrypted.
 */
export function deriveBirthMonthDay(dateOfBirth: string | null | undefined): {
  birthMonth: number | null;
  birthDay: number | null;
} {
  if (!dateOfBirth) return { birthMonth: null, birthDay: null };
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateOfBirth);
  if (!match) return { birthMonth: null, birthDay: null };
  const birthMonth = Number(match[2]);
  const birthDay = Number(match[3]);
  if (birthMonth < 1 || birthMonth > 12 || birthDay < 1 || birthDay > 31) {
    return { birthMonth: null, birthDay: null };
  }
  return { birthMonth, birthDay };
}

/**
 * Encrypt the provided plaintext employee PII fields into their `*Encrypted`
 * columns. Returns a patch carrying: the encrypted columns (only for fields
 * present in `source`), the plaintext columns explicitly set to NULL so no
 * plaintext is ever persisted, and a single `piiKeyId` for the row. `piiKeyId`
 * is only set when at least one field was actually encrypted.
 *
 * When `dateOfBirth` is in the source, the non-PII `birthMonth`/`birthDay`
 * columns are derived alongside the encrypted DOB so the company birthday
 * calendar can still filter/sort in SQL without decrypting anything.
 */
export async function encryptEmployeePii(
  crypto: CryptoProvider,
  source: Partial<Record<EmployeePiiPlaintextKey, string | null | undefined>>,
): Promise<Record<string, string | number | null>> {
  const patch: Record<string, string | number | null> = {};
  let keyId: string | null = null;
  for (const plaintextKey of Object.keys(EMPLOYEE_PII_FIELDS) as EmployeePiiPlaintextKey[]) {
    if (!(plaintextKey in source)) continue;
    const encryptedColumn = EMPLOYEE_PII_FIELDS[plaintextKey];
    const rawValue = source[plaintextKey];
    // Always null the plaintext column so nothing leaks even when clearing.
    patch[plaintextKey] = null;
    if (rawValue === null || rawValue === undefined || rawValue === '') {
      patch[encryptedColumn] = null;
      continue;
    }
    const { ciphertext, keyId: fieldKeyId } = await crypto.encrypt('pii', rawValue);
    patch[encryptedColumn] = ciphertext;
    keyId = fieldKeyId;
  }
  // Keep the non-PII birthday derivation in lock-step with the encrypted DOB.
  if ('dateOfBirth' in source) {
    const { birthMonth, birthDay } = deriveBirthMonthDay(source.dateOfBirth);
    patch['birthMonth'] = birthMonth;
    patch['birthDay'] = birthDay;
  }
  if (keyId !== null) patch['piiKeyId'] = keyId;
  return patch;
}

/**
 * Hydrate an employee row's plaintext PII fields from their encrypted columns.
 * Returns a new object (immutable) where each plaintext PII key holds the
 * decrypted value (or null), and the `*Encrypted` columns + `piiKeyId` are
 * stripped so ciphertext never reaches an API response.
 */
export async function decryptEmployeePii<
  T extends Record<string, unknown> & { piiKeyId?: string | null },
>(crypto: CryptoProvider, row: T): Promise<T> {
  const keyId = row.piiKeyId ?? null;
  const hydrated: Record<string, unknown> = { ...row };
  for (const plaintextKey of Object.keys(EMPLOYEE_PII_FIELDS) as EmployeePiiPlaintextKey[]) {
    const encryptedColumn = EMPLOYEE_PII_FIELDS[plaintextKey];
    const ciphertext = row[encryptedColumn];
    hydrated[plaintextKey] =
      typeof ciphertext === 'string' && ciphertext.length > 0 && keyId
        ? await crypto.decrypt('pii', ciphertext, keyId)
        : null;
    delete hydrated[encryptedColumn];
  }
  delete hydrated['piiKeyId'];
  return hydrated as T;
}

export type AppRole =
  | 'employee'
  | 'manager'
  | 'hr'
  | 'director'
  | 'system_admin'
  | 'finance'
  | 'interviewer';
type EmploymentStatus =
  | 'permanent'
  | 'probation'
  | 'contract_1'
  | 'contract_2'
  | 'contract_3'
  | 'contract_4'
  | 'contract_5'
  | 'internship';

export interface AuthUser {
  id: string;
  email: string;
  role: AppRole;
  /** Additional roles assigned via the user_roles table (excludes the primary role). */
  extraRoles: AppRole[];
}

export interface InviteProfile {
  fullName?: string;
  // Free-form code that must match an existing job_grades.code (FK enforced at DB).
  jobGrade?: string;
  employmentStatus?: EmploymentStatus;
  salaryCurrency?: string;
  // ISO 3166-1 alpha-2; FK to countries.code. Defaults to 'ID'.
  countryCode?: string;
  // Line manager (employees.id). Null/undefined leaves the column empty.
  managerId?: string;
  // Override the country's defaultProbationDays for this employee. Anything
  // passed here wins; otherwise we look up countries.defaultProbationDays.
  // Set to 0 to skip probation entirely.
  probationDays?: number;
  // Department / cost-centre assignment. FK to cost_centers.id.
  costCenterId?: string;
  // Free-form job title (distinct from the structured `jobGrade` slug).
  title?: string;
  // Caller-supplied employee code (overrides the auto-generated `RKS-XXXXXX`).
  // Must be unique. Trimmed + uppercased before insert.
  employeeCode?: string;
  // ISO datetime for joinDate. Defaults to "now" when omitted.
  joinDate?: string;
  // Explicit override for probation end date. When set, takes precedence over
  // (joinDate + probationDays). Pass null to clear probation entirely.
  probationEndDate?: string | null;
  // Extended profile fields
  gender?: string;
  dateOfBirth?: string;
  placeOfBirth?: string;
  hometown?: string;
  religion?: string;
  lastEducation?: string;
  idCardAddress?: string;
  residentialAddress?: string;
  bankAccountHolderName?: string;
  salaryBasis?: string;
  bpjsKesehatanNo?: string;
  bpjsKetenagakerjaanNo?: string;
  emergencyContactName?: string;
  emergencyContactNumber?: string;
  emergencyContactRelation?: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  accessExpiresIn: number;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CRYPTO_PROVIDER) private readonly crypto: CryptoProvider,
    private readonly jwt: JwtService,
  ) {}

  async invite(
    email: string,
    password: string,
    role: AppRole = 'employee',
    profile: InviteProfile = {},
  ): Promise<AuthUser> {
    const normEmail = email.trim().toLowerCase();

    const existing = await this.db.select().from(users).where(eq(users.email, normEmail)).limit(1);
    if (existing.length > 0) throw new ConflictException('Email already registered');

    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

    const [userRow] = await this.db
      .insert(users)
      .values({ email: normEmail, passwordHash, role })
      .returning({ id: users.id, email: users.email, role: users.role });
    if (!userRow) throw new Error('Failed to create user');

    const employeeCode =
      profile.employeeCode?.trim().toUpperCase() ||
      'RKS-' + randomBytes(3).toString('hex').toUpperCase();
    const fullName = profile.fullName?.trim() || (normEmail.split('@')[0] ?? 'User');
    const countryCode = profile.countryCode ?? 'ID';
    const joinDate = profile.joinDate ? new Date(profile.joinDate) : new Date();
    if (Number.isNaN(joinDate.getTime())) {
      throw new BadRequestException('joinDate is not a valid ISO date');
    }
    const probationDays = await resolveProbationDays(this.db, countryCode, profile.probationDays);
    let probationEndDate: Date | null;
    if (profile.probationEndDate === null) {
      probationEndDate = null;
    } else if (profile.probationEndDate) {
      const parsed = new Date(profile.probationEndDate);
      if (Number.isNaN(parsed.getTime())) {
        throw new BadRequestException('probationEndDate is not a valid ISO date');
      }
      probationEndDate = parsed;
    } else {
      probationEndDate =
        probationDays > 0
          ? new Date(joinDate.getTime() + probationDays * 24 * 60 * 60 * 1000)
          : null;
    }

    if (profile.employeeCode) {
      const [clash] = await this.db
        .select({ id: employees.id })
        .from(employees)
        .where(eq(employees.employeeCode, employeeCode))
        .limit(1);
      if (clash) throw new ConflictException(`employeeCode ${employeeCode} already in use`);
    }

    // Encrypt the special-category / contact PII at rest before insert. The
    // plaintext columns are nulled by the helper so nothing sensitive lands in
    // the clear.
    const piiPatch = await encryptEmployeePii(this.crypto, {
      dateOfBirth: profile.dateOfBirth,
      religion: profile.religion,
      idCardAddress: profile.idCardAddress,
      residentialAddress: profile.residentialAddress,
      bankAccountHolderName: profile.bankAccountHolderName,
      bpjsKesehatanNo: profile.bpjsKesehatanNo,
      bpjsKetenagakerjaanNo: profile.bpjsKetenagakerjaanNo,
      emergencyContactName: profile.emergencyContactName,
      emergencyContactNumber: profile.emergencyContactNumber,
      emergencyContactRelation: profile.emergencyContactRelation,
    });

    let employeeId: string | null;
    try {
      const [emp] = await this.db
        .insert(employees)
        .values({
          employeeCode,
          fullName,
          email: normEmail,
          jobGrade: profile.jobGrade ?? 'associate',
          title: profile.title?.trim() || null,
          employmentStatus: profile.employmentStatus ?? 'permanent',
          salaryCurrency: profile.salaryCurrency ?? 'IDR',
          countryCode,
          costCenterId: profile.costCenterId ?? null,
          managerId: profile.managerId ?? null,
          joinDate,
          probationEndDate,
          gender: profile.gender ?? null,
          placeOfBirth: profile.placeOfBirth ?? null,
          hometown: profile.hometown ?? null,
          lastEducation: profile.lastEducation ?? null,
          salaryBasis: profile.salaryBasis ?? null,
          ...piiPatch,
        })
        .returning({ id: employees.id });
      employeeId = emp?.id ?? null;
    } catch {
      // Employee row already exists (e.g. reinvite case) — leave it alone.
      const [existing] = await this.db
        .select({ id: employees.id })
        .from(employees)
        .where(eq(employees.email, normEmail))
        .limit(1);
      employeeId = existing?.id ?? null;
    }

    // Link the user row to its employee row. Without this, downstream
    // lookups keyed on users.employee_id (admin reset-password, workflow
    // ownership joins, etc.) silently miss every freshly invited account.
    if (employeeId) {
      await this.db
        .update(users)
        .set({ employeeId, updatedAt: new Date() })
        .where(eq(users.id, userRow.id));
    }

    // Bootstrap an empty payroll profile so HR can edit salary later. Base
    // salary is encrypted ciphertext of 0 — never stored as plaintext.
    if (employeeId) {
      const { ciphertext, keyId } = await this.crypto.encryptNumber('salary', 0);
      try {
        await this.db.insert(employeePayrollProfiles).values({
          employeeId,
          countryCode,
          baseSalaryEncrypted: ciphertext,
          keyId,
        });
      } catch {
        // Profile may already exist on reinvite — leave it alone.
      }
    }

    return userRow as AuthUser;
  }

  async verifyCredentials(email: string, password: string): Promise<AuthUser> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email.trim().toLowerCase()))
      .limit(1);
    if (!row) throw new UnauthorizedException('Invalid credentials');
    const ok = await argon2.verify(row.passwordHash, password);
    if (!ok) throw new UnauthorizedException('Invalid credentials');

    // Block login for inactive employees
    if (row.employeeId) {
      const [emp] = await this.db
        .select({ active: employees.active })
        .from(employees)
        .where(eq(employees.id, row.employeeId))
        .limit(1);
      if (emp && !emp.active) {
        throw new UnauthorizedException('Account is disabled');
      }
    }

    await this.db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, row.id));
    const extraRoles = await this.loadExtraRoles(row.id, row.role);
    return { id: row.id, email: row.email, role: row.role, extraRoles };
  }

  /**
   * Load additional roles assigned via the user_roles table. The primary
   * users.role is excluded so the returned list is purely additive — callers
   * compute the effective role set as `[user.role, ...extraRoles]`.
   */
  private async loadExtraRoles(userId: string, primary: AppRole): Promise<AppRole[]> {
    const rows = await this.db
      .select({ role: userRoles.role })
      .from(userRoles)
      .where(eq(userRoles.userId, userId));
    const out: AppRole[] = [];
    const seen = new Set<AppRole>([primary]);
    for (const r of rows) {
      if (seen.has(r.role)) continue;
      seen.add(r.role);
      out.push(r.role);
    }
    return out;
  }

  async changePassword(userId: string, current: string, next: string): Promise<void> {
    if (current === next) throw new BadRequestException('New password must differ');
    const [row] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!row) throw new UnauthorizedException();
    const ok = await argon2.verify(row.passwordHash, current);
    if (!ok) throw new UnauthorizedException('Current password incorrect');
    const passwordHash = await argon2.hash(next, { type: argon2.argon2id });
    await this.db
      .update(users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(users.id, userId));
    // revoke all refresh tokens to force re-login on other devices
    await this.db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(eq(refreshTokens.userId, userId));
  }

  async issueTokens(
    user: AuthUser,
    meta: { ip?: string; userAgent?: string } = {},
  ): Promise<TokenPair> {
    const accessTtl = ttlSeconds(process.env.JWT_ACCESS_TTL ?? '15m');
    const refreshTtl = ttlSeconds(process.env.JWT_REFRESH_TTL ?? '7d');
    const accessToken = await this.jwt.signAsync(
      { sub: user.id, email: user.email, role: user.role, extraRoles: user.extraRoles },
      { secret: required('JWT_ACCESS_SECRET'), expiresIn: accessTtl },
    );
    const rawRefresh = randomBytes(48).toString('base64url');
    const tokenHash = hash(rawRefresh);
    const expiresAt = new Date(Date.now() + refreshTtl * 1000);
    await this.db.insert(refreshTokens).values({
      userId: user.id,
      tokenHash,
      expiresAt,
      userAgent: meta.userAgent?.slice(0, 512),
      ip: meta.ip?.slice(0, 64),
    });
    const refreshToken = `${user.id}.${rawRefresh}`;
    return { accessToken, refreshToken, accessExpiresIn: accessTtl };
  }

  async rotateRefresh(
    refreshToken: string,
    meta: { ip?: string; userAgent?: string } = {},
  ): Promise<TokenPair> {
    const [userId, raw] = refreshToken.split('.');
    if (!userId || !raw) throw new UnauthorizedException();
    const tokenHash = hash(raw);
    const now = new Date();
    const [row] = await this.db
      .select()
      .from(refreshTokens)
      .where(
        and(
          eq(refreshTokens.userId, userId),
          eq(refreshTokens.tokenHash, tokenHash),
          isNull(refreshTokens.revokedAt),
          gt(refreshTokens.expiresAt, now),
        ),
      )
      .limit(1);
    if (!row) throw new UnauthorizedException();
    await this.db.update(refreshTokens).set({ revokedAt: now }).where(eq(refreshTokens.id, row.id));
    const [userRow] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!userRow) throw new UnauthorizedException();

    // Block token refresh for inactive employees
    if (userRow.employeeId) {
      const [emp] = await this.db
        .select({ active: employees.active })
        .from(employees)
        .where(eq(employees.id, userRow.employeeId))
        .limit(1);
      if (emp && !emp.active) {
        throw new UnauthorizedException('Account is disabled');
      }
    }

    const extraRoles = await this.loadExtraRoles(userRow.id, userRow.role);
    return this.issueTokens(
      { id: userRow.id, email: userRow.email, role: userRow.role, extraRoles },
      meta,
    );
  }

  async revoke(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    const [userId, raw] = refreshToken.split('.');
    if (!userId || !raw) return;
    await this.db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.userId, userId), eq(refreshTokens.tokenHash, hash(raw))));
  }

  async resetPassword(targetUserId: string, actorUserId: string): Promise<string> {
    if (targetUserId === actorUserId) {
      throw new BadRequestException('Cannot reset your own password via this endpoint');
    }
    const password = randomBytes(12).toString('base64url');
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    await this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ passwordHash, updatedAt: new Date() })
        .where(eq(users.id, targetUserId));
      await tx
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(eq(refreshTokens.userId, targetUserId));
    });
    return password;
  }

  async me(userId: string): Promise<AuthUser> {
    const [row] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!row) throw new UnauthorizedException();
    const extraRoles = await this.loadExtraRoles(row.id, row.role);
    return { id: row.id, email: row.email, role: row.role, extraRoles };
  }

  async getTotpStatus(userId: string): Promise<{ enabled: boolean }> {
    const [row] = await this.db
      .select({ totpEnabled: users.totpEnabled })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!row) throw new UnauthorizedException();
    return { enabled: row.totpEnabled };
  }

  async setupTotp(
    userId: string,
  ): Promise<{ secret: string; otpauthUrl: string; qrDataUrl: string }> {
    const [row] = await this.db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!row) throw new UnauthorizedException();
    const secret = generateTotpSecret();
    const otpauthUrl = `otpauth://totp/${encodeURIComponent('HR Portal')}:${encodeURIComponent(row.email)}?secret=${secret}&issuer=${encodeURIComponent('HR Portal')}&algorithm=SHA1&digits=6&period=30`;
    const qrDataUrl = await QRCode.toDataURL(otpauthUrl);
    return { secret, otpauthUrl, qrDataUrl };
  }

  async verifyAndEnableTotp(
    userId: string,
    secret: string,
    code: string,
  ): Promise<{ recoveryCodes: string[] }> {
    const [statusRow] = await this.db
      .select({ totpEnabled: users.totpEnabled })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!statusRow) throw new UnauthorizedException();
    if (statusRow.totpEnabled) throw new ConflictException('TOTP already enabled');

    const isValid = verifyTotpToken(secret, code);
    if (!isValid) throw new BadRequestException('Invalid TOTP code');
    const plainCodes = Array.from({ length: 8 }, () =>
      randomBytes(5).toString('base64url').slice(0, 8).toUpperCase(),
    );
    const hashedCodes = await Promise.all(
      plainCodes.map((c) => argon2.hash(c, { type: argon2.argon2id })),
    );
    // HR-42: encrypt the TOTP seed at rest. A plaintext seed in the DB lets any
    // reader mint valid 2FA codes, defeating the step-up the audit relies on.
    // Recovery codes are already argon2 hashes; we keep them out of plaintext
    // too by encrypting the JSON array of hashes into one blob (same key).
    const secretEnc = await this.crypto.encrypt('pii', secret);
    const recoveryEnc = await this.crypto.encrypt('pii', JSON.stringify(hashedCodes));
    await this.db
      .update(users)
      .set({
        totpSecretEncrypted: secretEnc.ciphertext,
        totpKeyId: secretEnc.keyId,
        totpEnabled: true,
        totpEnabledAt: new Date(),
        totpRecoveryCodesEncrypted: recoveryEnc.ciphertext,
      })
      .where(eq(users.id, userId));
    return { recoveryCodes: plainCodes };
  }

  /**
   * Step-up verify (HR-42): read the encrypted TOTP seed for a user, decrypt
   * it, and check the supplied code. This is the verify path the audit step-up
   * relies on — the seed is decrypted only transiently in-process and never
   * returned to the caller. Returns false when 2FA is not enabled or no seed
   * is stored.
   */
  async verifyTotpForUser(userId: string, code: string): Promise<boolean> {
    const [row] = await this.db
      .select({
        totpEnabled: users.totpEnabled,
        totpSecretEncrypted: users.totpSecretEncrypted,
        totpKeyId: users.totpKeyId,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!row) throw new UnauthorizedException();
    if (!row.totpEnabled || !row.totpSecretEncrypted || !row.totpKeyId) return false;
    const secret = await this.crypto.decrypt('pii', row.totpSecretEncrypted, row.totpKeyId);
    return verifyTotpToken(secret, code);
  }

  async disableTotp(userId: string, currentPassword: string): Promise<void> {
    const [row] = await this.db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!row) throw new UnauthorizedException();
    const valid = await argon2.verify(row.passwordHash, currentPassword);
    if (!valid) throw new UnauthorizedException('Invalid password');
    await this.db
      .update(users)
      .set({
        totpSecretEncrypted: null,
        totpKeyId: null,
        totpEnabled: false,
        totpEnabledAt: null,
        totpRecoveryCodesEncrypted: null,
      })
      .where(eq(users.id, userId));
  }
}

function ttlSeconds(spec: string): number {
  const m = /^(\d+)([smhd])$/.exec(spec);
  if (!m) return 900;
  return Number(m[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[m[2] as 's' | 'm' | 'h' | 'd'];
}

function hash(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

function required(key: string): string {
  const v = process.env[key];
  if (!v) throw new Error(`missing env: ${key}`);
  return v;
}

async function resolveProbationDays(
  db: Db,
  countryCode: string,
  override: number | undefined,
): Promise<number> {
  if (typeof override === 'number' && Number.isFinite(override) && override >= 0) return override;
  const [row] = await db
    .select({ days: countries.defaultProbationDays })
    .from(countries)
    .where(eq(countries.code, countryCode))
    .limit(1);
  return row?.days ?? 90;
}
