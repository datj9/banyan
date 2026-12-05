/**
 * Integration tests for `/hr/holidays` — read-only listing endpoint.
 *
 * Verifies the response carries both the legacy `dates: string[]` array and
 * the richer `holidays: {date,name}[]` array, that employees can read it, and
 * that validation behaviour (including the structured LEAVE_RANGE_TOO_LARGE
 * code for ranges > 366 days) is unchanged.
 */

import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import {
  startPostgresContainer,
  stopPostgresContainer,
  type ContainerHandle,
} from '@test/postgres-container';
import { bootIntegrationApp, shutdownIntegrationApp, type IntegrationApp } from '@test/app-factory';
import { loginAs, resetAuthFixtureCache } from '@test/auth';
import { DB, type Db } from '@/db/db.module';
import { publicHolidays } from '@/db/schema';

interface HolidayEntry {
  date: string;
  name: string;
}

interface ListResponse {
  dates: string[];
  holidays: HolidayEntry[];
}

describe('/hr/holidays — integration', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;
  let db: Db;

  beforeAll(async () => {
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container);
    db = integration.app.get<Db>(DB);

    // Seed deterministic holiday rows in a year reserved for these tests.
    await db
      .insert(publicHolidays)
      .values([
        { countryCode: 'ID', date: '2031-08-17', name: 'Independence Day' },
        { countryCode: 'ID', date: '2031-01-01', name: 'New Year' },
        { countryCode: 'ID', date: '2031-12-25', name: 'Christmas' },
        { countryCode: 'VN', date: '2031-09-02', name: 'National Day' },
      ])
      .onConflictDoNothing();
  }, 120_000);

  afterAll(async () => {
    if (integration) await shutdownIntegrationApp(integration);
    if (container) await stopPostgresContainer(container);
    resetAuthFixtureCache();
  });

  it('returns 401 when no Authorization header is sent', async () => {
    const res = await request(integration.app.getHttpServer()).get(
      '/hr/holidays?country=ID&from=2031-01-01&to=2031-12-31',
    );
    expect(res.status).toBe(401);
  });

  it('returns dates and holidays with names sorted ascending', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .get('/hr/holidays?country=ID&from=2031-01-01&to=2031-12-31')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const body = res.body as ListResponse;

    // Legacy `dates` field must still be present.
    expect(body.dates).toEqual(['2031-01-01', '2031-08-17', '2031-12-25']);

    // Richer `holidays` payload must include names paired with dates.
    expect(body.holidays).toEqual([
      { date: '2031-01-01', name: 'New Year' },
      { date: '2031-08-17', name: 'Independence Day' },
      { date: '2031-12-25', name: 'Christmas' },
    ]);

    // dates must mirror holidays[].date exactly (backward compatibility).
    expect(body.dates).toEqual(body.holidays.map((h) => h.date));
  });

  it('returns empty arrays when no holidays match the range', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .get('/hr/holidays?country=ID&from=2040-01-01&to=2040-12-31')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const body = res.body as ListResponse;
    expect(body.dates).toEqual([]);
    expect(body.holidays).toEqual([]);
  });

  it('employees can read the endpoint', async () => {
    const token = await loginAs(integration, 'employee');
    const res = await request(integration.app.getHttpServer())
      .get('/hr/holidays?country=VN&from=2031-01-01&to=2031-12-31')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    const body = res.body as ListResponse;
    expect(body.holidays).toEqual([{ date: '2031-09-02', name: 'National Day' }]);
    expect(body.dates).toEqual(['2031-09-02']);
  });

  it('returns 400 when country is missing or malformed', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .get('/hr/holidays?country=idn&from=2031-01-01&to=2031-12-31')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
  });

  it('returns 400 when from/to are not YYYY-MM-DD', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .get('/hr/holidays?country=ID&from=2031/01/01&to=2031-12-31')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
  });

  it('returns 400 when from is after to', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .get('/hr/holidays?country=ID&from=2031-12-31&to=2031-01-01')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
  });

  it('returns structured LEAVE_RANGE_TOO_LARGE when range exceeds 366 days', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .get('/hr/holidays?country=ID&from=2031-01-01&to=2032-12-31')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('LEAVE_RANGE_TOO_LARGE');
    expect(res.body.field).toBe('to');
  });
});
