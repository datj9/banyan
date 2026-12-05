// Unit tests for round-template DTO validation and pure build helpers.
// The controller's CRUD endpoints need a DB; we cover validation paths and
// the buildRoundTemplate{Values,Patch} helpers here.

import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  RoundTemplateCreateDto,
  RoundTemplatePatchDto,
  buildRoundTemplateValues,
  buildRoundTemplatePatch,
} from '@/recruitment/round-templates.controller';

async function checkCreate(input: Record<string, unknown>) {
  const dto = plainToInstance(RoundTemplateCreateDto, input);
  const errors = await validate(dto);
  return errors.map((e) => e.property);
}

async function checkPatch(input: Record<string, unknown>) {
  const dto = plainToInstance(RoundTemplatePatchDto, input);
  const errors = await validate(dto);
  return errors.map((e) => e.property);
}

describe('RoundTemplateCreateDto', () => {
  it('accepts a minimal valid body', async () => {
    expect(await checkCreate({ name: 'Tech Screen', expectedMinutes: 45 })).toEqual([]);
  });

  it('accepts a fully populated valid body', async () => {
    expect(
      await checkCreate({
        name: 'Onsite Loop',
        description: 'Full-day onsite with engineering panel',
        expectedMinutes: 240,
      }),
    ).toEqual([]);
  });

  it('rejects missing name', async () => {
    expect(await checkCreate({ expectedMinutes: 30 })).toContain('name');
  });

  it('rejects empty name', async () => {
    expect(await checkCreate({ name: '', expectedMinutes: 30 })).toContain('name');
  });

  it('rejects name longer than 200 chars', async () => {
    expect(await checkCreate({ name: 'x'.repeat(201), expectedMinutes: 30 })).toContain('name');
  });

  it('rejects missing expectedMinutes', async () => {
    expect(await checkCreate({ name: 'Tech Screen' })).toContain('expectedMinutes');
  });

  it('rejects expectedMinutes below 5', async () => {
    expect(await checkCreate({ name: 'Tech Screen', expectedMinutes: 4 })).toContain(
      'expectedMinutes',
    );
  });

  it('rejects expectedMinutes above 480', async () => {
    expect(await checkCreate({ name: 'Tech Screen', expectedMinutes: 481 })).toContain(
      'expectedMinutes',
    );
  });

  it('rejects non-integer expectedMinutes', async () => {
    expect(await checkCreate({ name: 'Tech Screen', expectedMinutes: 45.5 })).toContain(
      'expectedMinutes',
    );
  });

  it('accepts boundary values 5 and 480', async () => {
    expect(await checkCreate({ name: 'A', expectedMinutes: 5 })).toEqual([]);
    expect(await checkCreate({ name: 'A', expectedMinutes: 480 })).toEqual([]);
  });
});

describe('RoundTemplatePatchDto', () => {
  it('accepts an empty body', async () => {
    expect(await checkPatch({})).toEqual([]);
  });

  it('accepts a single name update', async () => {
    expect(await checkPatch({ name: 'Updated' })).toEqual([]);
  });

  it('accepts a single expectedMinutes update', async () => {
    expect(await checkPatch({ expectedMinutes: 60 })).toEqual([]);
  });

  it('rejects empty name', async () => {
    expect(await checkPatch({ name: '' })).toContain('name');
  });

  it('rejects expectedMinutes outside range', async () => {
    expect(await checkPatch({ expectedMinutes: 1 })).toContain('expectedMinutes');
    expect(await checkPatch({ expectedMinutes: 1000 })).toContain('expectedMinutes');
  });
});

describe('buildRoundTemplateValues', () => {
  const actor = 'user-1';

  it('trims name and description', () => {
    const dto = plainToInstance(RoundTemplateCreateDto, {
      name: '  Tech Screen  ',
      description: '  Initial call  ',
      expectedMinutes: 30,
    });
    const values = buildRoundTemplateValues(dto, actor);
    expect(values).toEqual({
      name: 'Tech Screen',
      description: 'Initial call',
      expectedMinutes: 30,
      createdByUserId: actor,
    });
  });

  it('nullifies a missing description', () => {
    const dto = plainToInstance(RoundTemplateCreateDto, {
      name: 'Tech Screen',
      expectedMinutes: 30,
    });
    const values = buildRoundTemplateValues(dto, actor);
    expect(values.description).toBeNull();
  });

  it('passes through createdByUserId', () => {
    const dto = plainToInstance(RoundTemplateCreateDto, {
      name: 'Tech Screen',
      expectedMinutes: 30,
    });
    expect(buildRoundTemplateValues(dto, 'specific-user').createdByUserId).toBe('specific-user');
  });
});

describe('buildRoundTemplatePatch', () => {
  it('returns null when nothing is set', () => {
    const dto = plainToInstance(RoundTemplatePatchDto, {});
    expect(buildRoundTemplatePatch(dto)).toBeNull();
  });

  it('trims name when set', () => {
    const dto = plainToInstance(RoundTemplatePatchDto, { name: '  Screen  ' });
    expect(buildRoundTemplatePatch(dto)).toEqual({ name: 'Screen' });
  });

  it('trims description and turns empty into null', () => {
    const trimmed = buildRoundTemplatePatch(
      plainToInstance(RoundTemplatePatchDto, { description: '  notes  ' }),
    );
    expect(trimmed).toEqual({ description: 'notes' });

    const cleared = buildRoundTemplatePatch(
      plainToInstance(RoundTemplatePatchDto, { description: '   ' }),
    );
    expect(cleared).toEqual({ description: null });
  });

  it('passes expectedMinutes through unchanged', () => {
    const dto = plainToInstance(RoundTemplatePatchDto, { expectedMinutes: 90 });
    expect(buildRoundTemplatePatch(dto)).toEqual({ expectedMinutes: 90 });
  });

  it('does not include updatedAt (controller adds it)', () => {
    const dto = plainToInstance(RoundTemplatePatchDto, { name: 'Screen' });
    expect(buildRoundTemplatePatch(dto)).not.toHaveProperty('updatedAt');
  });
});
