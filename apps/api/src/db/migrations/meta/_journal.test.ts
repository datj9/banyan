/**
 * Coherence test for the Drizzle migration journal.
 *
 * Why: a previous revision of `main` shipped with `0031_*.sql` referenced from
 * code but missing from `_journal.json` between `0030` and `0032`. The gap was
 * silently fixed by a later commit, but nothing prevents it from recurring.
 *
 * What this asserts:
 *   1. Every `NNNN_*.sql` file under `apps/api/src/db/migrations` has a
 *      matching `tag` entry in `_journal.json` (no orphaned files).
 *   2. Every journal `tag` has a matching `.sql` file (no phantom entries).
 *   3. The `NNNN` numeric prefixes form a contiguous sequence starting at 0
 *      with no gaps.
 *   4. Every journal entry's `idx` matches the file's numeric prefix.
 *
 * Cost: pure unit, runs in milliseconds, zero deps.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';

const MIGRATIONS_DIR = resolve(__dirname, '..');
const JOURNAL_PATH = join(__dirname, '_journal.json');

interface JournalEntry {
  idx: number;
  tag: string;
}

interface Journal {
  entries: JournalEntry[];
}

function readJournal(): Journal {
  const raw = readFileSync(JOURNAL_PATH, 'utf8');
  return JSON.parse(raw) as Journal;
}

function listSqlFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((file) => /^\d{4}_.*\.sql$/.test(file))
    .sort();
}

function tagFromFile(file: string): string {
  return file.replace(/\.sql$/, '');
}

function indexFromTag(tag: string): number {
  const match = /^(\d{4})_/.exec(tag);
  if (!match) {
    throw new Error(`Cannot extract idx from tag: ${tag}`);
  }
  return Number(match[1]);
}

describe('drizzle migration journal', () => {
  const sqlFiles = listSqlFiles();
  const journal = readJournal();

  it('lists at least one migration', () => {
    expect(sqlFiles.length).toBeGreaterThan(0);
    expect(journal.entries.length).toBeGreaterThan(0);
  });

  it('every .sql file has a matching journal entry', () => {
    const journalTags = new Set(journal.entries.map((entry) => entry.tag));
    const orphanedFiles = sqlFiles.filter((file) => !journalTags.has(tagFromFile(file)));
    expect(orphanedFiles).toEqual([]);
  });

  it('every journal entry has a matching .sql file', () => {
    const fileTags = new Set(sqlFiles.map(tagFromFile));
    const phantomEntries = journal.entries
      .map((entry) => entry.tag)
      .filter((tag) => !fileTags.has(tag));
    expect(phantomEntries).toEqual([]);
  });

  it('migration NNNN sequence is contiguous starting at 0', () => {
    const indices = sqlFiles.map((file) => indexFromTag(tagFromFile(file)));
    const expected = Array.from({ length: indices.length }, (_value, position) => position);
    expect(indices).toEqual(expected);
  });

  it('every journal entry idx matches the file numeric prefix', () => {
    const mismatches = journal.entries.filter((entry) => entry.idx !== indexFromTag(entry.tag));
    expect(mismatches).toEqual([]);
  });
});
