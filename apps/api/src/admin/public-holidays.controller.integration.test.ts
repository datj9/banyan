/**
 * Integration tests for `/admin/public-holidays` — CRUD + role matrix.
 *
 * Behaviour mirrors /admin/cost-centers but the entity has a composite unique
 * key on (country_code, date) and writes go through hard delete (holidays are
 * facts tied to a calendar slot, not entities with status history).
 */

import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import {
  startPostgresContainer,
  stopPostgresContainer,
  type ContainerHandle,
} from '@test/postgres-container';
import { bootIntegrationApp, shutdownIntegrationApp, type IntegrationApp } from '@test/app-factory';
import { loginAs, resetAuthFixtureCache } from '@test/auth';
import { DB, type Db } from '@/db/db.module';
import { publicHolidays } from '@/db/schema';
import type { AppRole } from '@/auth/auth.service';

interface Holiday {
  id: string;
  countryCode: string;
  date: string;
  name: string;
}

interface ListResponse {
  holidays: Holiday[];
}

interface OneResponse {
  holiday: Holiday;
}

interface ManyResponse {
  holidays: Holiday[];
}

const WRITE_ALLOWED: readonly AppRole[] = ['hr', 'system_admin'];
const WRITE_DENIED: readonly AppRole[] = ['employee', 'manager', 'director', 'finance'];

describe('/admin/public-holidays — integration', () => {
  let container: ContainerHandle;
  let integration: IntegrationApp;
  let db: Db;

  beforeAll(async () => {
    container = await startPostgresContainer();
    integration = await bootIntegrationApp(container);
    db = integration.app.get<Db>(DB);
  }, 120_000);

  afterAll(async () => {
    if (integration) await shutdownIntegrationApp(integration);
    if (container) await stopPostgresContainer(container);
    resetAuthFixtureCache();
  });

  it('returns 401 when no Authorization header is sent', async () => {
    const response = await request(integration.app.getHttpServer()).get('/admin/public-holidays');
    expect(response.status).toBe(401);
  });

  it('hr can create, list, patch, and delete a holiday', async () => {
    const token = await loginAs(integration, 'hr');
    const date = `2029-05-${String(Math.floor(Math.random() * 27) + 1).padStart(2, '0')}`;
    const name = `Lifecycle Day ${Date.now()}`;

    const createRes = await request(integration.app.getHttpServer())
      .post('/admin/public-holidays')
      .set('Authorization', `Bearer ${token}`)
      .send({ countryCode: 'id', date, name });
    expect(createRes.status).toBe(201);
    const created = (createRes.body as OneResponse).holiday;
    expect(created.countryCode).toBe('ID');
    expect(created.name).toBe(name);

    const listRes = await request(integration.app.getHttpServer())
      .get('/admin/public-holidays?country=ID&year=2029')
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);
    expect((listRes.body as ListResponse).holidays.some((h) => h.id === created.id)).toBe(true);

    const renamed = `${name} (renamed)`;
    const patchRes = await request(integration.app.getHttpServer())
      .patch(`/admin/public-holidays/${created.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: renamed });
    expect(patchRes.status).toBe(200);
    expect((patchRes.body as OneResponse).holiday.name).toBe(renamed);

    const deleteRes = await request(integration.app.getHttpServer())
      .delete(`/admin/public-holidays/${created.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(deleteRes.status).toBe(200);

    const [persisted] = await db
      .select()
      .from(publicHolidays)
      .where(eq(publicHolidays.id, created.id));
    expect(persisted).toBeUndefined();
  });

  it('returns 400 when countryCode is unknown', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .post('/admin/public-holidays')
      .set('Authorization', `Bearer ${token}`)
      .send({ countryCode: 'ZZ', date: '2029-02-15', name: 'Ghost Day' });
    expect(res.status).toBe(400);
  });

  it('returns 409 on duplicate (country, date)', async () => {
    const token = await loginAs(integration, 'hr');
    const date = '2030-03-15';
    const first = await request(integration.app.getHttpServer())
      .post('/admin/public-holidays')
      .set('Authorization', `Bearer ${token}`)
      .send({ countryCode: 'ID', date, name: 'First' });
    expect(first.status).toBe(201);
    const second = await request(integration.app.getHttpServer())
      .post('/admin/public-holidays')
      .set('Authorization', `Bearer ${token}`)
      .send({ countryCode: 'ID', date, name: 'Second' });
    expect(second.status).toBe(409);
  });

  it('creates one holiday per day for a multi-day range', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .post('/admin/public-holidays')
      .set('Authorization', `Bearer ${token}`)
      .send({ countryCode: 'id', date: '2033-04-10', endDate: '2033-04-12', name: 'Range Day' });

    expect(res.status).toBe(201);
    const holidays = (res.body as ManyResponse).holidays;
    expect(holidays.map((h) => h.date)).toEqual(['2033-04-10', '2033-04-11', '2033-04-12']);
    expect(holidays.every((h) => h.countryCode === 'ID' && h.name === 'Range Day')).toBe(true);

    const listRes = await request(integration.app.getHttpServer())
      .get('/admin/public-holidays?country=ID&year=2033')
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);
    expect(
      (listRes.body as ListResponse).holidays
        .filter((h) => h.name === 'Range Day')
        .map((h) => h.date),
    ).toEqual(['2033-04-10', '2033-04-11', '2033-04-12']);
  });

  it('keeps legacy single holiday response when endDate equals date', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .post('/admin/public-holidays')
      .set('Authorization', `Bearer ${token}`)
      .send({
        countryCode: 'ID',
        date: '2033-05-01',
        endDate: '2033-05-01',
        name: 'Single Range Day',
      });

    expect(res.status).toBe(201);
    expect((res.body as OneResponse).holiday.date).toBe('2033-05-01');
    expect((res.body as ManyResponse).holidays).toBeUndefined();
  });

  it('returns 400 when endDate is before date', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .post('/admin/public-holidays')
      .set('Authorization', `Bearer ${token}`)
      .send({ countryCode: 'ID', date: '2033-06-10', endDate: '2033-06-09', name: 'Bad Range' });

    expect(res.status).toBe(400);
  });

  it('returns 409 for overlapping range and inserts no partial rows', async () => {
    const token = await loginAs(integration, 'hr');
    const first = await request(integration.app.getHttpServer())
      .post('/admin/public-holidays')
      .set('Authorization', `Bearer ${token}`)
      .send({ countryCode: 'ID', date: '2033-07-11', name: 'Existing Overlap' });
    expect(first.status).toBe(201);

    const res = await request(integration.app.getHttpServer())
      .post('/admin/public-holidays')
      .set('Authorization', `Bearer ${token}`)
      .send({
        countryCode: 'ID',
        date: '2033-07-10',
        endDate: '2033-07-12',
        name: 'Blocked Range',
      });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(
      'one or more dates in the range already have a public holiday for ID',
    );

    const listRes = await request(integration.app.getHttpServer())
      .get('/admin/public-holidays?country=ID&year=2033')
      .set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);
    expect(
      (listRes.body as ListResponse).holidays.filter((h) => h.name === 'Blocked Range'),
    ).toHaveLength(0);
  });

  it('returns 400 when range exceeds 31 days', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .post('/admin/public-holidays')
      .set('Authorization', `Bearer ${token}`)
      .send({
        countryCode: 'ID',
        date: '2033-08-01',
        endDate: '2033-09-01',
        name: 'Too Long Range',
      });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('date range must not exceed 31 days');
  });

  it('returns 400 for an invalid calendar date (Feb 31)', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .post('/admin/public-holidays')
      .set('Authorization', `Bearer ${token}`)
      .send({ countryCode: 'ID', date: '2033-02-31', name: 'Invalid Cal' });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('date must be a valid calendar date');
  });

  it('returns 400 for an invalid endDate calendar value (Apr 31)', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .post('/admin/public-holidays')
      .set('Authorization', `Bearer ${token}`)
      .send({
        countryCode: 'ID',
        date: '2033-04-29',
        endDate: '2033-04-31',
        name: 'Invalid End Cal',
      });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('endDate must be a valid calendar date');
  });

  it.each(
    WRITE_ALLOWED.map((role, index) => ({
      role,
      start: `2034-${String(index + 1).padStart(2, '0')}-10`,
      end: `2034-${String(index + 1).padStart(2, '0')}-11`,
    })),
  )('allows $role to POST a holiday range', async ({ role, start, end }) => {
    const token = await loginAs(integration, role);
    const res = await request(integration.app.getHttpServer())
      .post('/admin/public-holidays')
      .set('Authorization', `Bearer ${token}`)
      .send({
        countryCode: 'ID',
        date: start,
        endDate: end,
        name: `Permitted Range ${role} ${Date.now()}`,
      });
    expect(res.status).toBe(201);
    expect((res.body as ManyResponse).holidays).toHaveLength(2);
  });

  it.each(WRITE_DENIED)('denies %s POST a holiday range with 403', async (role) => {
    const token = await loginAs(integration, role);
    const res = await request(integration.app.getHttpServer())
      .post('/admin/public-holidays')
      .set('Authorization', `Bearer ${token}`)
      .send({
        countryCode: 'ID',
        date: '2034-12-10',
        endDate: '2034-12-11',
        name: `Denied Range ${role}`,
      });
    expect(res.status).toBe(403);
  });

  it('returns 404 on PATCH for an unknown id', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .patch('/admin/public-holidays/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Nope' });
    expect(res.status).toBe(404);
  });

  it('returns 404 on DELETE for an unknown id', async () => {
    const token = await loginAs(integration, 'hr');
    const res = await request(integration.app.getHttpServer())
      .delete('/admin/public-holidays/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(404);
  });

  it.each(
    WRITE_ALLOWED.map((role, index) => ({
      role,
      date: `2031-${String(index + 1).padStart(2, '0')}-15`,
    })),
  )('allows $role to POST a holiday', async ({ role, date }) => {
    const token = await loginAs(integration, role);
    const res = await request(integration.app.getHttpServer())
      .post('/admin/public-holidays')
      .set('Authorization', `Bearer ${token}`)
      .send({
        countryCode: 'ID',
        date,
        name: `Permitted ${role} ${Date.now()}`,
      });
    expect(res.status).toBe(201);
  });

  it.each(WRITE_DENIED)('denies %s POST a holiday with 403', async (role) => {
    const token = await loginAs(integration, role);
    const res = await request(integration.app.getHttpServer())
      .post('/admin/public-holidays')
      .set('Authorization', `Bearer ${token}`)
      .send({ countryCode: 'ID', date: '2032-01-01', name: `Denied ${role}` });
    expect(res.status).toBe(403);
  });
});
