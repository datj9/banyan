// Guard test: every `CryptoField` in crypto.port.ts must have a matching
// Transit key created by infra/openbao/init.sh.
//
// Why this exists: a developer added 'llm' to the CryptoField union (and
// wrote a NOTE in crypto.port.ts about the OpenBao requirement) but forgot
// to add `llm` to the key list in init.sh. The first time anyone tried to
// save LLM config in openbao mode, the api returned 500 with
// `OpenBao HTTP 403 for .../v1/transit/encrypt/llm: permission denied`.
// OpenBao returns that error when you encrypt against a key that doesn't
// exist — the api AppRole's policy is correct (transit/encrypt/+) but the
// key material is missing. This test pins the invariant so the next field
// addition can't silently land half-done.
//
// The test reads both files at runtime, so it stays accurate if either is
// edited. It does NOT exec init.sh — that's an operator step (requires
// unsealed OpenBao + BAO_TOKEN), and is covered by the existing
// init.sh comment that points here.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// __dirname = apps/api/src/crypto   →   repo root is four levels up.
const REPO_ROOT = resolve(__dirname, '../../../..');
const PORT_PATH = resolve(REPO_ROOT, 'apps/api/src/crypto/crypto.port.ts');
const INIT_SH_PATH = resolve(REPO_ROOT, 'infra/openbao/init.sh');

/** Extract the field names from `type CryptoField = 'a' | 'b' | ...` in crypto.port.ts. */
function cryptoFieldsFromPort(): string[] {
  const src = readFileSync(PORT_PATH, 'utf8');
  // Match the union: `type CryptoField = 'salary' | 'bank' | ... | 'llm'`
  const match = src.match(/type\s+CryptoField\s*=\s*([^;]+);/);
  if (!match) {
    throw new Error(
      `could not locate \`type CryptoField = ...\` in ${PORT_PATH} — ` +
        'if you renamed the type, update this test too',
    );
  }
  const fields = [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  if (fields.length === 0) {
    throw new Error('CryptoField union parsed empty — check the regex');
  }
  return fields;
}

/** Extract the field names from the `for field in a b c; do` loop in init.sh. */
function cryptoFieldsFromInitSh(): string[] {
  const src = readFileSync(INIT_SH_PATH, 'utf8');
  // The Transit-key loop is the only `for field in ...; do` in the file;
  // pin that by requiring the body to call transit/keys/$field.
  const match = src.match(/for\s+field\s+in\s+([^\n]+);\s*do[\s\S]*?transit\/keys\/\$field/);
  if (!match) {
    throw new Error(
      `could not locate the \`for field in ...\` Transit-key loop in ${INIT_SH_PATH} — ` +
        'if you refactored the loop, update this test to match',
    );
  }
  return match[1].trim().split(/\s+/).filter(Boolean);
}

describe('infra/openbao/init.sh is in lockstep with CryptoField', () => {
  const fields = cryptoFieldsFromPort();
  const initShFields = cryptoFieldsFromInitSh();

  it.each(fields)('CryptoField %s has a matching Transit key in init.sh', (field) => {
    expect(initShFields).toContain(field);
  });

  it('init.sh does not create a key that no CryptoField uses', () => {
    // Reverse direction: catches the case where someone removed a field
    // from the union but left its key in init.sh. Not strictly a runtime
    // bug (extra keys are harmless) but it's dead config that misleads
    // the next operator and should be cleaned up.
    const extras = initShFields.filter((f) => !fields.includes(f));
    expect(
      extras,
      `init.sh declares transit keys for ${JSON.stringify(extras)} ` +
        'but those names are not in the CryptoField union — ' +
        'either add the field to crypto.port.ts or remove the key from init.sh',
    ).toEqual([]);
  });
});
