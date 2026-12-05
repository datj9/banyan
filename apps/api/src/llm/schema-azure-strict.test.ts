import { describe, it, expect } from 'vitest';
import { z, ZodObject, ZodOptional, ZodArray, ZodRecord, ZodTypeAny } from 'zod';
import { cvCandidateSchema } from '@/cv/cv-parser.service';
import { receiptSchema } from '@/receipts/receipt-parser.service';
import { buildMappingSchemaFor } from '@/admin/employees-import.service';

// Azure OpenAI's strict structured-output mode (which OpenRouter rotates into
// when serving openai/* models) rejects schemas where:
//   1. any property in `properties` is missing from `required` — Zod's
//      `.optional()` emits exactly that shape. Use `.nullable()` instead.
//   2. `additionalProperties` is anything other than `false` — Zod's
//      `z.record(z.string(), ...)` emits `additionalProperties: <schema>`. Use
//      a fixed-key `z.object({...})` instead, built at the time of the call
//      from the known set of keys.
//
// These tests fail loudly if a future engineer reintroduces either pattern in
// a generateObject schema, before the bug reaches prod.

function findOptionalPaths(schema: ZodTypeAny, path: string[] = []): string[] {
  if (schema instanceof ZodOptional) {
    return [path.join('.') || '<root>'];
  }
  if (schema instanceof ZodObject) {
    const shape = schema.shape as Record<string, ZodTypeAny>;
    return Object.entries(shape).flatMap(([key, child]) =>
      findOptionalPaths(child, [...path, key]),
    );
  }
  if (schema instanceof ZodArray) {
    return findOptionalPaths(schema.element as ZodTypeAny, [...path, '[]']);
  }
  return [];
}

function findRecordPaths(schema: ZodTypeAny, path: string[] = []): string[] {
  if (schema instanceof ZodRecord) {
    return [path.join('.') || '<root>'];
  }
  if (schema instanceof ZodObject) {
    const shape = schema.shape as Record<string, ZodTypeAny>;
    return Object.entries(shape).flatMap(([key, child]) => findRecordPaths(child, [...path, key]));
  }
  if (schema instanceof ZodArray) {
    return findRecordPaths(schema.element as ZodTypeAny, [...path, '[]']);
  }
  return [];
}

describe('LLM schemas are Azure-strict compatible', () => {
  it('cvCandidateSchema has no .optional() fields', () => {
    expect(findOptionalPaths(cvCandidateSchema)).toEqual([]);
  });

  it('receiptSchema has no .optional() fields', () => {
    expect(findOptionalPaths(receiptSchema)).toEqual([]);
  });

  it('employees import mapping schema has no .optional() fields', () => {
    const schema = buildMappingSchemaFor(['Email', 'Full Name', 'Department']);
    expect(findOptionalPaths(schema)).toEqual([]);
  });

  it('employees import mapping schema has no z.record() (no additionalProperties)', () => {
    const schema = buildMappingSchemaFor(['Email', 'Full Name', 'Department']);
    expect(findRecordPaths(schema)).toEqual([]);
  });

  it('employees import mapping schema lists every parsed header as a fixed key', () => {
    const headers = ['Email', 'Full Name', 'Department'];
    const schema = buildMappingSchemaFor(headers);
    const mappingShape = (schema.shape.mapping as ZodObject<Record<string, ZodTypeAny>>).shape;
    expect(Object.keys(mappingShape).sort()).toEqual([...headers].sort());
  });

  it('detector flags .optional() when it does appear', () => {
    const bad = z.object({ a: z.string(), b: z.string().optional() });
    expect(findOptionalPaths(bad)).toEqual(['b']);
  });

  it('detector flags z.record() when it does appear', () => {
    const bad = z.object({ m: z.record(z.string(), z.string()) });
    expect(findRecordPaths(bad)).toEqual(['m']);
  });
});
