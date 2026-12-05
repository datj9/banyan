/**
 * Encryption-at-rest regression (HR-42). Proves the goal's central claim: a
 * DB dump of the sensitive columns shows ciphertext only — never plaintext.
 *
 * Drives the real write path (POST /auth/invite, which creates an employee
 * with PII + payroll profile) through the full AppModule, then reads the raw
 * rows back via direct SQL and asserts:
 *   - the legacy plaintext PII columns are NULL (never written going forward)
 *   - the *_encrypted columns hold a tagged ciphertext blob, not the input
 *   - the non-PII birth_month/birth_day derivation survived (calendar still works)
 *
 * Uses the default LocalCryptoProvider (AES-GCM) — the same write path runs
 * under OpenBao in prod; only the key custody differs, the at-rest shape is
 * identical (tagged ciphertext, plaintext nulled).
 */

import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { sql } from 'drizzle-orm';
import {
  startPostgresContainer,
  stopPostgresContainer,
  type ContainerHandle,
} from '@test/postgres-container';
import { bootIntegrationApp, shutdownIntegrationApp, type IntegrationApp } from '@test/app-factory';
import { loginAs, resetAuthFixtureCache } from '@test/auth';
import { DB, type Db } from '@/db/db.module';

const PLAINTEXT = {
  dateOfBirth: '1990-07-15',
  idCardAddress: 'Jl. Rahasia No. 42, Jakarta',
  bpjsKesehatanNo: '0001234567890',
  emergencyContactName: 'Siti Pertiwi',
  residentialAddress: 'Jl. Domisili No. 7, Bandung',
};

describe('encryption at rest — sensitive columns store ciphertext only (HR-42)', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;
  let db: Db;

  beforeAll(async () => {
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container, { s3Stub: true, stubQueues: true });
    db = integration.app.get<Db>(DB);
  }, 120_000);

  afterAll(async () => {
    if (integration) await shutdownIntegrationApp(integration);
    if (container) await stopPostgresContainer(container);
    resetAuthFixtureCache();
  });

  it('persists employee PII as ciphertext with plaintext columns nulled', async () => {
    const token = await loginAs(integration, 'hr');
    const email = `pii-at-rest-${Date.now()}@integration.test`;

    const res = await request(integration.app.getHttpServer())
      .post('/auth/invite')
      .set('Authorization', `Bearer ${token}`)
      .send({
        email,
        password: 'integration-test-password',
        role: 'employee',
        fullName: 'Encrypted Person',
        ...PLAINTEXT,
      });
    expect(res.status).toBeLessThan(300);

    const rows = await db.execute(sql`
      SELECT date_of_birth, dob_encrypted, pii_key_id,
             id_card_address, id_card_address_encrypted,
             bpjs_kesehatan_no, bpjs_kesehatan_no_encrypted,
             emergency_contact_name, emergency_contact_name_encrypted,
             residential_address, residential_address_encrypted,
             birth_month, birth_day
      FROM employees WHERE email = ${email} LIMIT 1
    `);
    const row = (rows as unknown as { rows: Record<string, unknown>[] }).rows[0];
    expect(row).toBeDefined();

    // Plaintext columns must be NULL going forward.
    expect(row.date_of_birth).toBeNull();
    expect(row.id_card_address).toBeNull();
    expect(row.bpjs_kesehatan_no).toBeNull();
    expect(row.emergency_contact_name).toBeNull();
    expect(row.residential_address).toBeNull();

    // Encrypted columns hold a non-empty blob that is NOT the plaintext.
    expect(typeof row.pii_key_id).toBe('string');
    const checks: Array<[unknown, string]> = [
      [row.dob_encrypted, PLAINTEXT.dateOfBirth],
      [row.id_card_address_encrypted, PLAINTEXT.idCardAddress],
      [row.bpjs_kesehatan_no_encrypted, PLAINTEXT.bpjsKesehatanNo],
      [row.emergency_contact_name_encrypted, PLAINTEXT.emergencyContactName],
      [row.residential_address_encrypted, PLAINTEXT.residentialAddress],
    ];
    for (const [ciphertext, plaintext] of checks) {
      expect(typeof ciphertext).toBe('string');
      expect((ciphertext as string).length).toBeGreaterThan(0);
      expect(ciphertext).not.toBe(plaintext);
      expect(ciphertext as string).not.toContain(plaintext);
    }

    // Non-PII birthday derivation survived for the company calendar.
    expect(Number(row.birth_month)).toBe(7);
    expect(Number(row.birth_day)).toBe(15);
  });
});
