// Unit tests for job-openings DTO validation and pure business logic.
// The controller itself requires a DB, so we test DTOs via class-validator
// and the extracted buildJobOpeningPatch / buildJobOpeningValues functions.

import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  JobOpeningCreateDto,
  JobOpeningPatchDto,
  buildJobOpeningPatch,
  buildJobOpeningValues,
} from '@/recruitment/job-openings.controller';
import { extractUserId } from '@/auth/extract-user-id';

// ─── DTO validation helpers ─────────────────────────────────────────────────

async function checkCreate(input: Record<string, unknown>) {
  const dto = plainToInstance(JobOpeningCreateDto, input);
  const errors = await validate(dto);
  return errors.map((e) => e.property);
}

async function checkPatch(input: Record<string, unknown>) {
  const dto = plainToInstance(JobOpeningPatchDto, input);
  const errors = await validate(dto);
  return errors.map((e) => e.property);
}

// ─── JobOpeningCreateDto ────────────────────────────────────────────────────

describe('JobOpeningCreateDto', () => {
  it('accepts a valid body with only required fields', async () => {
    expect(await checkCreate({ title: 'Senior Engineer' })).toEqual([]);
  });

  it('accepts a fully-populated valid body', async () => {
    expect(
      await checkCreate({
        title: 'Backend Engineer',
        department: 'Engineering',
        costCenterId: 'b3c1f7a4-1d4e-4a5c-bd9e-1f0a7c2e9b80',
        description: 'Build backend services',
        requirements: '3+ years TypeScript',
        location: 'Jakarta',
        employmentType: 'full_time',
      }),
    ).toEqual([]);
  });

  it('rejects missing title', async () => {
    expect(await checkCreate({})).toContain('title');
  });

  it('rejects title longer than 200 chars', async () => {
    expect(await checkCreate({ title: 'x'.repeat(201) })).toContain('title');
  });

  it('rejects non-string title', async () => {
    expect(await checkCreate({ title: 123 })).toContain('title');
  });

  it('rejects invalid employmentType', async () => {
    expect(await checkCreate({ title: 'Engineer', employmentType: 'freelance' })).toContain(
      'employmentType',
    );
  });

  it('accepts all valid employment types', async () => {
    for (const employmentType of ['full_time', 'part_time', 'contract', 'internship']) {
      expect(await checkCreate({ title: 'Role', employmentType })).toEqual([]);
    }
  });

  it('rejects location longer than 200 chars', async () => {
    expect(await checkCreate({ title: 'Role', location: 'x'.repeat(201) })).toContain('location');
  });

  it('rejects department longer than 200 chars', async () => {
    expect(await checkCreate({ title: 'Role', department: 'x'.repeat(201) })).toContain(
      'department',
    );
  });
});

// ─── JobOpeningPatchDto ─────────────────────────────────────────────────────

describe('JobOpeningPatchDto', () => {
  it('accepts empty body (all fields optional)', async () => {
    expect(await checkPatch({})).toEqual([]);
  });

  it('accepts a single field update', async () => {
    expect(await checkPatch({ title: 'Updated Title' })).toEqual([]);
  });

  it('accepts status update', async () => {
    for (const status of ['open', 'on_hold', 'closed']) {
      expect(await checkPatch({ status })).toEqual([]);
    }
  });

  it('rejects invalid status', async () => {
    expect(await checkPatch({ status: 'archived' })).toContain('status');
  });

  it('rejects invalid employmentType', async () => {
    expect(await checkPatch({ employmentType: 'volunteer' })).toContain('employmentType');
  });

  it('rejects title exceeding max length', async () => {
    expect(await checkPatch({ title: 'x'.repeat(201) })).toContain('title');
  });
});

// ─── buildJobOpeningPatch ───────────────────────────────────────────────────

describe('buildJobOpeningPatch', () => {
  it('returns null when no fields are provided', () => {
    const dto = plainToInstance(JobOpeningPatchDto, {});
    expect(buildJobOpeningPatch(dto)).toBeNull();
  });

  it('trims string fields', () => {
    const dto = plainToInstance(JobOpeningPatchDto, {
      title: '  Senior Engineer  ',
      department: '  Engineering  ',
      description: ' Build things ',
      requirements: ' 3+ years ',
      location: ' Jakarta ',
    });
    const patch = buildJobOpeningPatch(dto)!;
    expect(patch.title).toBe('Senior Engineer');
    expect(patch.department).toBe('Engineering');
    expect(patch.description).toBe('Build things');
    expect(patch.requirements).toBe('3+ years');
    expect(patch.location).toBe('Jakarta');
  });

  it('includes status when provided', () => {
    const dto = plainToInstance(JobOpeningPatchDto, { status: 'closed' });
    const patch = buildJobOpeningPatch(dto)!;
    expect(patch.status).toBe('closed');
  });

  it('includes employmentType when provided', () => {
    const dto = plainToInstance(JobOpeningPatchDto, { employmentType: 'contract' });
    const patch = buildJobOpeningPatch(dto)!;
    expect(patch.employmentType).toBe('contract');
  });

  it('passes costCenterId through without trimming', () => {
    const uuid = 'b3c1f7a4-1d4e-4a5c-bd9e-1f0a7c2e9b80';
    const dto = plainToInstance(JobOpeningPatchDto, { costCenterId: uuid });
    const patch = buildJobOpeningPatch(dto)!;
    expect(patch.costCenterId).toBe(uuid);
  });

  it('does not include updatedAt (controller adds it)', () => {
    const dto = plainToInstance(JobOpeningPatchDto, { title: 'Test' });
    const patch = buildJobOpeningPatch(dto)!;
    expect(patch).not.toHaveProperty('updatedAt');
  });

  it('includes only fields that are explicitly set', () => {
    const dto = plainToInstance(JobOpeningPatchDto, { title: 'New Title' });
    const patch = buildJobOpeningPatch(dto)!;
    expect(Object.keys(patch)).toEqual(['title']);
  });
});

// ─── buildJobOpeningValues ──────────────────────────────────────────────────

describe('buildJobOpeningValues', () => {
  const userId = 'user-abc-123';

  it('builds values with required fields only', () => {
    const dto = plainToInstance(JobOpeningCreateDto, { title: 'Engineer' });
    const values = buildJobOpeningValues(dto, userId);
    expect(values).toEqual({
      title: 'Engineer',
      department: null,
      costCenterId: null,
      description: null,
      requirements: null,
      location: null,
      employmentType: 'full_time',
      createdByUserId: userId,
    });
  });

  it('trims all string fields', () => {
    const dto = plainToInstance(JobOpeningCreateDto, {
      title: '  Backend Dev  ',
      department: '  Tech  ',
      description: ' Build APIs ',
      requirements: ' TypeScript ',
      location: ' Remote ',
    });
    const values = buildJobOpeningValues(dto, userId);
    expect(values.title).toBe('Backend Dev');
    expect(values.department).toBe('Tech');
    expect(values.description).toBe('Build APIs');
    expect(values.requirements).toBe('TypeScript');
    expect(values.location).toBe('Remote');
  });

  it('defaults employmentType to full_time when not provided', () => {
    const dto = plainToInstance(JobOpeningCreateDto, { title: 'Role' });
    const values = buildJobOpeningValues(dto, userId);
    expect(values.employmentType).toBe('full_time');
  });

  it('respects explicitly set employmentType', () => {
    const dto = plainToInstance(JobOpeningCreateDto, {
      title: 'Intern',
      employmentType: 'internship',
    });
    const values = buildJobOpeningValues(dto, userId);
    expect(values.employmentType).toBe('internship');
  });

  it('sets createdByUserId from the caller', () => {
    const dto = plainToInstance(JobOpeningCreateDto, { title: 'Role' });
    const values = buildJobOpeningValues(dto, 'specific-user-id');
    expect(values.createdByUserId).toBe('specific-user-id');
  });

  it('nullifies optional fields when not provided', () => {
    const dto = plainToInstance(JobOpeningCreateDto, { title: 'Role' });
    const values = buildJobOpeningValues(dto, userId);
    expect(values.department).toBeNull();
    expect(values.costCenterId).toBeNull();
    expect(values.description).toBeNull();
    expect(values.requirements).toBeNull();
    expect(values.location).toBeNull();
  });
});

// ─── extractUserId (HR-16 regression) ───────────────────────────────────────
//
// The JWT strategy's validate() returns { id, email, role } — NOT { sub, ... }.
// The create handler must use req.user.id, not req.user.sub.
// This test guards against that regression by asserting extractUserId()
// returns the correct `id` field from the JWT-shaped user object.

describe('extractUserId', () => {
  it('returns the id field from a JWT-shaped user object', () => {
    const jwtUser = { id: 'user-abc-123', email: 'hr@example.com', role: 'hr' as const };
    expect(extractUserId(jwtUser)).toBe('user-abc-123');
  });

  it('does not accidentally return undefined when sub is missing', () => {
    const jwtUser = {
      id: 'user-xyz-789',
      email: 'admin@example.com',
      role: 'system_admin' as const,
    };
    const result = extractUserId(jwtUser);
    expect(result).not.toBeUndefined();
    expect(result).toBe('user-xyz-789');
  });
});
