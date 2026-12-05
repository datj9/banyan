# ADR 0001: Country-Extensible Payroll Attributes

## Status

Accepted. Shipped in MR A (this MR). MR B preconditions are recorded here but not
implemented by this MR.

## Context

Before this change, the payroll engine had exactly two categorical employee inputs,
both hardcoded: Indonesia's `ptkp_status` (PTKP/TER category) and Vietnam's
`region_code`. Both lived as dedicated columns on `employee_payroll_profiles`, both had
their valid-value lists hardcoded as `VN_REGIONS` / `ID_PTKP` arrays in
`admin/payroll-profiles.controller.ts:244-249`, and the engine's categorical dispatch
(`payroll.context.ts:13-24`, `deriveEmployeeIndices`) mapped a category string to one of
exactly two integer slots via DB-row constants seeded per country
(`ptkp_map_tk0`, `ptkp_map_k4`, etc., `seed/payroll.id.ts:52-63`).

Adding a new country's categorical input meant a code change in at least three places:
the hardcoded array, the two-slot index mapping, and (for anything beyond a flat rate
lookup) a new nested `if`/`eq` chain in the seeded formula, because `rate_lookup_flat`
takes a literal `table: string` (`payroll.types.ts:20`) rather than branching on the
category itself.

We needed a way to declare a country's categorical/numeric employee inputs as data, and
give the formula AST a way to branch on them, without touching the calculation path that
currently produces correct payslips for ID and VN.

## Decision

### 1. What shipped

- A data-declared per-country attribute namespace: `country_payroll_attributes` (the
  schema — key, type, enum values, required, label) and `employee_payroll_attributes`
  (the per-employee values). Adding a country's categorical input becomes a data
  operation (a row insert), not a code change.
- Three new AST ops on `FormulaAst`: `attr_num` (read a numeric attribute, throws if
  unset), `match` (branch on an enum/string attribute with a mandatory `default`), and
  `round` (statutory rounding with an explicit mode and precision, independent of the
  existing `round2` helper).
- `formula_version` on `payslip_lines`, defaulted to `1` so every pre-existing row reads
  `1` with no backfill needed.
- Schema-driven profile validation (`CountryAttributesService`) replacing the hardcoded
  `VN_REGIONS` / `ID_PTKP` arrays in `payroll-profiles.controller.ts:244-249`.

This MR changes no calculation path. The runner is untouched, `deriveEmployeeIndices`
and `payroll.context.ts` are untouched, the calculator passes empty attribute maps
everywhere, and no seeded formula uses a new op. `employee_payroll_attributes` is
backfilled once and then written by nothing — it sits inert until MR B.

Because the runner passes no attributes yet, a saved formula using `attr_num` or `match`
would throw for every employee in every run. Admin component create/update (and preview)
therefore reject formulas containing either op with a 400 — a temporary gate defined in
one place, `RUN_GATED_OPS` in `apps/api/src/payroll/payroll.run-gate.ts`. The engine and
validator support for both ops is complete and tested in isolation; MR B lifts the gate
once the runner wires attributes. `round` is not gated.

### 2. Goal 1, restated honestly

The original goal was "add any country with zero migrations." That is not what this
ships. The honest claim is:

> Zero migrations for statutes expressible as rate tables plus enum dispatch.

Malaysia is the counterexample, and it breaks the honest claim three separate ways:

- EPF age bands need date arithmetic. `EmployeeFieldName` has no date member
  (`payroll.types.ts:22-29`), so there is no field the engine can read a birth date or
  service date from.
- SOCSO and EIS are fixed-amount-per-wage-band tables, not a rate applied to a value and
  not a cumulative marginal bracket. `rate_lookup_flat` returns `rate * value`
  (`payroll.engine.ts:160-168`); cumulative `bracket_lookup_marginal` accumulates across
  thresholds. Neither shape expresses "look up a flat amount for the wage band a value
  falls into." That requires the deferred `table_lookup` op (see below).
- PCB (Malaysia's monthly tax deduction) needs year-to-date accumulation, which is the
  deferred `ytd` feature, not a missing op.

`table_lookup` is the first thing Malaysia, the Philippines, or Singapore will hit when
this gets extended to them.

### 3. Ops are append-only; semantics are frozen once merged

An op's behavior, once shipped, never changes. New behavior gets a new op or a new
additive rounding mode — never a change to an existing case. This is what lets a
`formula_snapshot` written today still mean exactly what it meant when the calculator
evaluates it years later, regardless of how many ops get added in between.

This is enforced mechanically, not just by convention: the frozen fixture at
`apps/api/src/payroll/__fixtures__/ast-conformance.json` pins the expected output of
every op (all 18 pre-existing plus the 3 new ones) at its current semantics. Editing an
existing fixture entry is editing the recorded semantics of a shipped op, and is
forbidden. A companion meta-test fails the build if a new op lands in `FormulaAst`
without a corresponding fixture entry, so the append-only rule cannot be silently
skipped by forgetting to add a fixture case.

### 4. `CURRENT_AST_VERSION` tags the engine, not the AST shape

`CURRENT_AST_VERSION` (`payroll.types.ts`) versions the evaluator, not the shape of the
AST. Because ops are append-only and never change semantics, a `formula_snapshot`
written under an older engine version evaluates identically under a later one — there is
nothing to migrate. `formula_version` on `payslip_lines` records which engine version
produced a line, purely for audit traceability; it is not consulted to select
alternate evaluation logic. Bump `CURRENT_AST_VERSION` only when the evaluator itself
changes in a way a reader of an old snapshot needs to know about.

### 5. Deliberately deferred

- **`ytd`** — year-to-date accumulation. Not half-built; entirely absent. December
  reconciliation is unimplemented: `id_pph21_yearend_2024` is referenced by exactly one
  line in the repo, its own seed definition (`seed/payroll.id.ts:231`), commented "not
  used in monthly TER; seeded for completeness." Adding `ytd` would make the calculator
  stateful over encrypted prior payslip lines, which is a materially larger change than
  this MR's scope.
- **`table_lookup`** — flat-amount-per-band lookup. Noted above as the first gap Malaysia,
  the Philippines, or Singapore will hit. Deferred because MR A ships zero consumers of
  it; adding an unused op before a real formula needs it is exactly the kind of premature
  surface this MR avoids elsewhere.
- **`clamp` / `prorate`** — pure sugar. `clamp(x, lo, hi)` is `min(max(x, lo), hi)`
  expressible with existing ops. Every op is a forever audit commitment once shipped (see
  decision 3); adding sugar ops that save a few AST nodes is not worth another permanent
  semantics contract.
- **Collapsing Indonesia's TER A/B/C tables into a single `match`** — the three tables are
  three real statutory rate schedules (PMK 168 Lampiran A/B/C), not an artifact of the
  engine's limitations, and stay three tables. Collapsing the nested `if`/`eq` chain in
  `seed/payroll.id.ts:249-283` into a `match` would change a seeded, already-shipped
  formula, which would give `formula_snapshot` an unexplained shape change in the same MR
  that also changed the engine. Any such change ships on its own, separately reviewable.
- **`CountryPack`** — a proposed module-packaging abstraction for country-specific
  payroll logic. Deferred with zero implementations behind it. This repo's own
  `design-principles.md` treats one implementation as premature abstraction; zero is
  worse. Revisit once a second real country needs the extensibility this MR adds.
- **The `'ID'` default sweep** — `apps/api/src/db/schema/core.ts:123` defaults new
  employees to `countryCode: 'ID'` across roughly seven call sites. Out of scope: it is
  an existing default unrelated to the attribute namespace and touching it here would
  widen the diff with no calculation benefit.
- **`bank_file_formats`, holiday/region tables, all module-packaging work** — future
  extensibility surface with no current consumer. Deferred for the same reason as
  `CountryPack`: building for a requirement that does not exist yet.

### 6. Why `dependents` is not in the attribute namespace

`ptkp_status` and `region_code` are declared as attributes because each carries a
wrong-country-default hazard (see decision 7): a value that means something specific to
one country's schema but defaults to a nonsense value for another. `dependents` has
neither problem. It is already a first-class `EmployeeFieldName` read directly from
`employee_payroll_profiles.dependents`, and a missing or zero value is universally
correct across countries — there is no schema default that silently misrepresents an
employee's actual dependents count. Declaring `dependents` in both the legacy column and
the attribute namespace would create two paths to the same value that could diverge with
no country-gating reason to justify the duplication.

### 7. Invariant H2: country-gated derivation

`employee_payroll_profiles.ptkp_status` defaults to `'TK/0'` for every employee,
including Vietnamese ones (`db/schema/payroll.ts:101`). Any derivation, fallback, or
backfill touching attributes must iterate the country's declared schema keys
(`country_payroll_attributes` rows for that `country_code`), never the raw legacy
columns directly. Iterating raw columns means a VN employee, who never set `ptkp_status`,
acquires it anyway at its Indonesian schema default, and schema validation then rejects
that employee's next profile edit because `ptkp_status` was never declared for VN.

MR A obeys this invariant in the T1 backfill, which filters on `country_code` and
`value <> ''` before inserting an attribute row, and in the T6 validator, which validates
only against the keys the employee's own country declares. MR B inherits the same
obligation for every runner read.

### 8. MR B preconditions

`employee_payroll_attributes` ships inert in this MR: backfilled once at migration time,
written by nothing, read by no calculation path. This is deliberate — it isolates the
schema and AST-op work in this MR from any calculation risk — together with the run gate
in §1, which stops a component using `attr_num`/`match` from being saved until MR B wires
attributes into the runner and removes the op from `RUN_GATED_OPS`.

MR B's job is to make attributes the single write source and derive the legacy columns
from them inside one transaction. The direction matters: seeded Indonesian formulas read
`ptkp_table_index`, which is derived from the legacy `ptkpStatus` column
(`payroll.calculator.ts:156` -> `payroll.context.ts:18`). If MR B wrote attributes without
also updating the legacy column in the same transaction, `ptkp_status` would sit at its
schema default `'TK/0'` and PPh 21 would compute silently on TER Table A — the wrong
table — with no existing test catching it.

This risk is concrete because there are four writers of `employee_payroll_profiles`
today, verified by inspection:

| Writer                                 | Line | In a transaction?                      | Writes ptkp/region? |
| -------------------------------------- | ---- | -------------------------------------- | ------------------- |
| `auth/auth.service.ts` (`invite()`)    | 401  | no, and wrapped in a swallow-all catch | no                  |
| `admin/employees.controller.ts`        | 701  | yes (tx opened :599)                   | no                  |
| `admin/become-employee.controller.ts`  | 343  | yes (tx opened :335)                   | yes                 |
| `admin/payroll-profiles.controller.ts` | 281  | no (`grep -c transaction` returns `0`) | yes                 |

A dual-write patch touching only one of these four writers, two of which have no
transaction and one of which swallows its own failures, would be a silent-divergence
generator rather than a real migration path. This is why MR A writes no attributes at
all, and why MR B must land the attributes-to-legacy derivation and the writer
consolidation together, inside a transaction, not incrementally.

Also recorded for MR B: the T1 backfill goes stale the moment MR A ships, since nothing
writes attributes afterward — MR B must re-run it as part of cutover, before any read
path depends on attribute data being current.

## Consequences

### Positive

- A new country's rate-table-and-enum-dispatch statute can be declared as data
  (`country_payroll_attributes` rows plus a formula using `match`/`attr_num`) rather than
  requiring a code change to a hardcoded array or a two-slot index mapping. (Usable
  once MR B lifts the `attr_num`/`match` run gate.)
- Existing ID and VN payslips are provably unaffected: the runner, the categorical
  dispatch, and every seeded formula are untouched, and a runner-level golden test
  (T10) plus the untouched unit goldens back this claim at the level payslips are
  actually produced.
- Old `formula_snapshot` rows remain explainable forever, mechanically enforced by the
  frozen append-only conformance fixture rather than left as an unverified promise.

### Negative / accepted debt

- Malaysia, the Philippines, and Singapore cannot be onboarded with zero migrations under
  this design alone — `table_lookup` and `ytd` are real gaps, deferred deliberately (see
  decision 5), not implemented here.
- `employee_payroll_attributes` is inert data until MR B ships the write path. Until
  then it provides no functional benefit beyond having the schema and a validated backfill
  in place.
- The T1 backfill goes stale immediately after this MR merges, since nothing keeps it in
  sync; MR B must re-run it at cutover (§9.3 of the implementation plan).
- `payroll.runner.ts` remains 992 lines, already over the repo's 800-line file-size
  guideline. This MR does not touch the runner and does not attempt an extraction; it is
  pre-existing debt, stated here and in the MR description rather than fixed
  opportunistically.

## Two pre-existing repo conditions found during this work

Neither is caused by or fixed by this MR. Both are flagged as debt, out of scope here.

1. **`pnpm db:generate` is structurally unusable for diffing.** The
   `db/migrations/meta/` directory has drizzle snapshots only through index 7, while
   migrations 0008 through 0072 were all hand-authored without corresponding snapshots.
   Drizzle therefore has no recent baseline to diff against when asked to generate a new
   migration from schema changes. The real guardrail against a silently-skipped migration
   is `meta/_journal.test.ts`, not `db:generate`'s own diffing.
2. **`pnpm typecheck` never typechecks any test file.** The base `tsconfig.json` excludes
   `src/**/*.test.ts`, and TypeScript's `extends` mechanism does not merge `exclude`
   arrays from the base config into an extending config. As a result,
   `tsconfig.test.json`'s `include` of test files is defeated by the inherited exclusion,
   and `pnpm typecheck` silently skips every test file in the repo.
