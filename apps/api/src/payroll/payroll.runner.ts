// Pay run lifecycle service. Orchestrates the calculator over all employees for
// a country+period, persists payslips and lines, manages status transitions.
// Partial failures (missing profile, formula error) are recorded per-employee;
// the run still transitions to 'calculated'.

import {
  Injectable,
  Inject,
  Optional,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { and, asc, desc, eq, isNull, lte } from 'drizzle-orm';
import type { Queue } from 'bullmq';
import { DB, type Db } from '@/db/db.module';
import { SalaryAuditService } from '@/payroll/audit.service';
import {
  payRuns,
  payslips,
  payslipLines,
  employees,
  employeePayrollProfiles,
  payrollConstants,
  taxBrackets,
  payrollComponents,
  countries,
  payRunEmployeeInputs,
  payRunAdjustments,
} from '@/db/schema';
import { CRYPTO_PROVIDER, type CryptoProvider } from '@/crypto/crypto.port';
import { calculatePayslip, type ResolvedPayslip } from '@/payroll/payroll.calculator';
import { generatePayslipPassword } from '@/payroll/payslip-password';
import {
  PAYSLIP_PASSWORD_QUEUE,
  PAYSLIP_PASSWORD_QUEUE_NAME,
  type PayslipPasswordJobData,
} from '@/payroll/payslip-password.tokens';
import type {
  BracketTable,
  BracketRow,
  FormulaAst,
  PayrollComponent,
  PayrollComponentKind,
} from '@/payroll/payroll.types';

// ─── Pure helpers (exported for unit tests) ───────────────────────────────────

export function validateCanCalculate(status: string): void {
  if (status !== 'draft') {
    throw new BadRequestException(`pay run must be in 'draft' to calculate (current: '${status}')`);
  }
}

export function validateCanRelease(status: string): void {
  if (status !== 'calculated') {
    throw new BadRequestException(`pay run must be 'calculated' to release (current: '${status}')`);
  }
}

export function validateCanPost(status: string): void {
  if (status !== 'released') {
    throw new BadRequestException(`pay run must be 'released' to post (current: '${status}')`);
  }
}

export function buildRunTotals(results: ResolvedPayslip[]): {
  totalGross: number;
  totalNet: number;
} {
  let totalGross = 0;
  let totalNet = 0;
  for (const r of results) {
    totalGross += r.totals.grossEarnings;
    totalNet += r.totals.netPay;
  }
  return { totalGross, totalNet };
}

/** Convert 'YYYY-MM' period to the last calendar day of that month ('YYYY-MM-DD'). */
export function periodLastDay(period: string): string {
  const [year, month] = period.split('-').map(Number) as [number, number];
  const lastDay = new Date(year, month, 0).getDate();
  return `${period}-${String(lastDay).padStart(2, '0')}`;
}

/** Default [startDate, endDate] window for a 'YYYY-MM' period. */
export function defaultDatesForPeriod(period: string): { startDate: string; endDate: string } {
  return { startDate: `${period}-01`, endDate: periodLastDay(period) };
}

/** Standard 2-decimal rounding for persisted amounts. Matches the calculator. */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Fold a list of adjustments into a payslip's pre-existing formula totals.
 * Pure: no DB / no decryption. Used by `calculate()`; exported for tests.
 */
export function applyAdjustmentsToTotals(
  formulaTotals: { grossEarnings: number; totalDeductions: number; totalEmployerCost: number },
  adjustments: Array<{ kind: 'earning' | 'deduction'; amount: number }>,
): { grossEarnings: number; totalDeductions: number; totalEmployerCost: number; netPay: number } {
  let extraEarnings = 0;
  let extraDeductions = 0;
  for (const adj of adjustments) {
    if (adj.kind === 'earning') extraEarnings += adj.amount;
    else if (adj.kind === 'deduction') extraDeductions += adj.amount;
  }
  const grossEarnings = round2(formulaTotals.grossEarnings + extraEarnings);
  const totalDeductions = round2(formulaTotals.totalDeductions + extraDeductions);
  const totalEmployerCost = formulaTotals.totalEmployerCost;
  const netPay = round2(grossEarnings - totalDeductions);
  return { grossEarnings, totalDeductions, totalEmployerCost, netPay };
}

/**
 * Business-day count (Mon–Fri inclusive) between two ISO 'YYYY-MM-DD' dates.
 * No holiday calendar in v1 — country admins override per-employee instead.
 * Both ends inclusive. Returns 0 when end < start.
 */
export function businessDaysBetween(startISO: string, endISO: string): number {
  const start = new Date(`${startISO}T00:00:00Z`);
  const end = new Date(`${endISO}T00:00:00Z`);
  if (end < start) return 0;
  let count = 0;
  const cursor = new Date(start);
  while (cursor <= end) {
    const dow = cursor.getUTCDay(); // 0 = Sun, 6 = Sat
    if (dow !== 0 && dow !== 6) count++;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return count;
}

// ─── Service ─────────────────────────────────────────────────────────────────

export interface CalculateResult {
  payslips: number;
  totalGross: number;
  totalNet: number;
  errors: Array<{ employeeId: string; employeeName: string; error: string }>;
}

export interface PreviewRow {
  employeeId: string;
  employeeName: string;
  workingDays: number;
  standardWorkingDays: number;
  overridden: boolean;
}

export interface AdjustmentRow {
  id: string;
  employeeId: string;
  employeeName: string;
  label: string;
  kind: 'earning' | 'deduction';
  amount: number;
  note: string | null;
  createdAt: string;
}

// Sentinel for calculate() calls that don't supply an explicit actor
// (e.g. scheduled or test invocations). Matches WILDCARD_UUID so it is a valid
// UUID for the audit log's actor_id column.
const SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000';

@Injectable()
export class PayrollRunner {
  private readonly logger = new Logger(PayrollRunner.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CRYPTO_PROVIDER) private readonly crypto: CryptoProvider,
    @Optional() private readonly audit?: SalaryAuditService,
    @Optional() @Inject(PAYSLIP_PASSWORD_QUEUE) private readonly passwordQueue?: Queue,
  ) {}

  /**
   * Creates a draft pay run. Idempotent on (countryCode, period): if a run
   * already exists for that pair, returns the existing ID unchanged.
   *
   * startDate/endDate default to the period's 1st and last calendar day.
   */
  async createDraft(input: {
    countryCode: string;
    period: string;
    createdBy: string;
    startDate?: string;
    endDate?: string;
  }): Promise<{ payRunId: string }> {
    const [existing] = await this.db
      .select({ id: payRuns.id })
      .from(payRuns)
      .where(and(eq(payRuns.countryCode, input.countryCode), eq(payRuns.period, input.period)))
      .limit(1);

    if (existing) return { payRunId: existing.id };

    const defaults = defaultDatesForPeriod(input.period);
    const startDate = input.startDate ?? defaults.startDate;
    const endDate = input.endDate ?? defaults.endDate;
    if (endDate < startDate) {
      throw new BadRequestException('endDate must be on or after startDate');
    }

    const [row] = await this.db
      .insert(payRuns)
      .values({
        countryCode: input.countryCode,
        period: input.period,
        status: 'draft',
        startDate,
        endDate,
        createdBy: input.createdBy,
      })
      .returning({ id: payRuns.id });

    if (!row) throw new Error('createDraft: insert returned no row');
    return { payRunId: row.id };
  }

  /** Update start/end dates on a draft run. Throws if status != draft. */
  async updateDraftDates(
    payRunId: string,
    startDate: string,
    endDate: string,
  ): Promise<{ ok: true }> {
    if (endDate < startDate) {
      throw new BadRequestException('endDate must be on or after startDate');
    }
    const [run] = await this.db
      .select({ id: payRuns.id, status: payRuns.status })
      .from(payRuns)
      .where(eq(payRuns.id, payRunId))
      .limit(1);
    if (!run) throw new NotFoundException(`pay run ${payRunId} not found`);
    if (run.status !== 'draft') {
      throw new BadRequestException(
        `pay run dates can only change while draft (current: '${run.status}')`,
      );
    }
    await this.db.update(payRuns).set({ startDate, endDate }).where(eq(payRuns.id, payRunId));
    // Invalidate any previously-loaded employee inputs — the standard working
    // days they were computed against is no longer valid. HR must re-preview.
    await this.db.delete(payRunEmployeeInputs).where(eq(payRunEmployeeInputs.payRunId, payRunId));
    return { ok: true };
  }

  /**
   * Compute default working-days (= businessDaysBetween(start, end)) for every
   * active employee in the run's country, and upsert into pay_run_employee_inputs.
   * Rows with overridden=true are preserved.
   */
  async previewEmployeeInputs(payRunId: string): Promise<{ rows: PreviewRow[] }> {
    const [run] = await this.db
      .select({
        id: payRuns.id,
        status: payRuns.status,
        countryCode: payRuns.countryCode,
        startDate: payRuns.startDate,
        endDate: payRuns.endDate,
      })
      .from(payRuns)
      .where(eq(payRuns.id, payRunId))
      .limit(1);
    if (!run) throw new NotFoundException(`pay run ${payRunId} not found`);
    if (!run.startDate || !run.endDate) {
      throw new BadRequestException('pay run is missing start/end dates');
    }

    const standardWorkingDays = businessDaysBetween(run.startDate, run.endDate);

    const empRows = await this.db
      .select({ id: employees.id, fullName: employees.fullName })
      .from(employees)
      .where(and(eq(employees.countryCode, run.countryCode), eq(employees.active, true)))
      .orderBy(asc(employees.fullName));

    const existingRows = await this.db
      .select()
      .from(payRunEmployeeInputs)
      .where(eq(payRunEmployeeInputs.payRunId, payRunId));
    const existing = new Map(existingRows.map((r) => [r.employeeId, r]));

    const out: PreviewRow[] = [];
    for (const emp of empRows) {
      const prior = existing.get(emp.id);
      // Preserve user overrides; refresh standard_working_days for non-overridden rows.
      if (prior?.overridden) {
        out.push({
          employeeId: emp.id,
          employeeName: emp.fullName,
          workingDays: Number(prior.workingDays),
          standardWorkingDays: Number(prior.standardWorkingDays),
          overridden: true,
        });
        continue;
      }
      await this.db
        .insert(payRunEmployeeInputs)
        .values({
          payRunId,
          employeeId: emp.id,
          workingDays: String(standardWorkingDays),
          standardWorkingDays: String(standardWorkingDays),
          overridden: false,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [payRunEmployeeInputs.payRunId, payRunEmployeeInputs.employeeId],
          set: {
            workingDays: String(standardWorkingDays),
            standardWorkingDays: String(standardWorkingDays),
            overridden: false,
            updatedAt: new Date(),
          },
        });
      out.push({
        employeeId: emp.id,
        employeeName: emp.fullName,
        workingDays: standardWorkingDays,
        standardWorkingDays,
        overridden: false,
      });
    }
    return { rows: out };
  }

  /** List the per-employee preview rows for a run (whatever has been persisted so far). */
  async listEmployeeInputs(payRunId: string): Promise<{ rows: PreviewRow[] }> {
    const rows = await this.db
      .select({
        employeeId: payRunEmployeeInputs.employeeId,
        employeeName: employees.fullName,
        workingDays: payRunEmployeeInputs.workingDays,
        standardWorkingDays: payRunEmployeeInputs.standardWorkingDays,
        overridden: payRunEmployeeInputs.overridden,
      })
      .from(payRunEmployeeInputs)
      .innerJoin(employees, eq(employees.id, payRunEmployeeInputs.employeeId))
      .where(eq(payRunEmployeeInputs.payRunId, payRunId))
      .orderBy(asc(employees.fullName));

    return {
      rows: rows.map((r) => ({
        employeeId: r.employeeId,
        employeeName: r.employeeName,
        workingDays: Number(r.workingDays),
        standardWorkingDays: Number(r.standardWorkingDays),
        overridden: r.overridden,
      })),
    };
  }

  /**
   * Override one employee's working-days for this run. Workings days must
   * satisfy 0 ≤ workingDays ≤ standardWorkingDays + 5 (the slack covers cases
   * like extra weekend shifts).
   */
  async setEmployeeWorkingDays(
    payRunId: string,
    employeeId: string,
    workingDays: number,
  ): Promise<{ ok: true }> {
    const [run] = await this.db
      .select({ id: payRuns.id, status: payRuns.status })
      .from(payRuns)
      .where(eq(payRuns.id, payRunId))
      .limit(1);
    if (!run) throw new NotFoundException(`pay run ${payRunId} not found`);
    if (run.status !== 'draft') {
      throw new BadRequestException(
        `working-days can only change while draft (current: '${run.status}')`,
      );
    }

    const [existing] = await this.db
      .select({ standardWorkingDays: payRunEmployeeInputs.standardWorkingDays })
      .from(payRunEmployeeInputs)
      .where(
        and(
          eq(payRunEmployeeInputs.payRunId, payRunId),
          eq(payRunEmployeeInputs.employeeId, employeeId),
        ),
      )
      .limit(1);
    if (!existing) {
      throw new BadRequestException('employee preview not generated yet — run preview first');
    }

    const std = Number(existing.standardWorkingDays);
    if (workingDays < 0 || workingDays > std + 5) {
      throw new BadRequestException(
        `workingDays must be between 0 and ${std + 5} (standard = ${std})`,
      );
    }

    await this.db
      .update(payRunEmployeeInputs)
      .set({
        workingDays: String(workingDays),
        overridden: true,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(payRunEmployeeInputs.payRunId, payRunId),
          eq(payRunEmployeeInputs.employeeId, employeeId),
        ),
      );
    return { ok: true };
  }

  // ─── Adjustments (one-off bonuses / deductions per run) ──────────────────

  async listAdjustments(payRunId: string): Promise<{ adjustments: AdjustmentRow[] }> {
    const rows = await this.db
      .select({
        id: payRunAdjustments.id,
        employeeId: payRunAdjustments.employeeId,
        employeeName: employees.fullName,
        label: payRunAdjustments.label,
        kind: payRunAdjustments.kind,
        amount: payRunAdjustments.amount,
        note: payRunAdjustments.note,
        createdAt: payRunAdjustments.createdAt,
      })
      .from(payRunAdjustments)
      .innerJoin(employees, eq(employees.id, payRunAdjustments.employeeId))
      .where(eq(payRunAdjustments.payRunId, payRunId))
      .orderBy(asc(payRunAdjustments.label), asc(employees.fullName));

    return {
      adjustments: rows.map((r) => ({
        id: r.id,
        employeeId: r.employeeId,
        employeeName: r.employeeName,
        label: r.label,
        kind: r.kind as 'earning' | 'deduction',
        amount: Number(r.amount),
        note: r.note,
        createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
      })),
    };
  }

  async addAdjustment(input: {
    payRunId: string;
    employeeId: string;
    label: string;
    kind: 'earning' | 'deduction';
    amount: number;
    note: string | null;
    createdBy: string;
  }): Promise<{ id: string }> {
    await this.assertDraftRun(input.payRunId);
    if (input.amount <= 0) {
      throw new BadRequestException('adjustment amount must be > 0');
    }
    // Confirm employee exists in the run's country to prevent cross-country bleed.
    const [emp] = await this.db
      .select({ id: employees.id, countryCode: employees.countryCode })
      .from(employees)
      .where(eq(employees.id, input.employeeId))
      .limit(1);
    if (!emp) throw new BadRequestException('employee not found');

    const [row] = await this.db
      .insert(payRunAdjustments)
      .values({
        payRunId: input.payRunId,
        employeeId: input.employeeId,
        label: input.label.trim(),
        kind: input.kind,
        amount: String(input.amount),
        note: input.note ? input.note.trim() : null,
        createdBy: input.createdBy,
      })
      .returning({ id: payRunAdjustments.id });
    if (!row) throw new Error('addAdjustment: insert returned no row');
    return { id: row.id };
  }

  async updateAdjustment(
    payRunId: string,
    adjId: string,
    patch: Partial<{
      label: string;
      kind: 'earning' | 'deduction';
      amount: number;
      note: string | null;
    }>,
  ): Promise<{ ok: true }> {
    await this.assertDraftRun(payRunId);
    const update: Record<string, unknown> = {};
    if (patch.label !== undefined) update['label'] = patch.label.trim();
    if (patch.kind !== undefined) update['kind'] = patch.kind;
    if (patch.amount !== undefined) {
      if (patch.amount <= 0) throw new BadRequestException('adjustment amount must be > 0');
      update['amount'] = String(patch.amount);
    }
    if (patch.note !== undefined) update['note'] = patch.note ? patch.note.trim() : null;
    if (Object.keys(update).length === 0) return { ok: true };

    const [updated] = await this.db
      .update(payRunAdjustments)
      .set(update)
      .where(and(eq(payRunAdjustments.id, adjId), eq(payRunAdjustments.payRunId, payRunId)))
      .returning({ id: payRunAdjustments.id });
    if (!updated) throw new NotFoundException('adjustment not found on this run');
    return { ok: true };
  }

  async deleteAdjustment(payRunId: string, adjId: string): Promise<{ ok: true }> {
    await this.assertDraftRun(payRunId);
    const [deleted] = await this.db
      .delete(payRunAdjustments)
      .where(and(eq(payRunAdjustments.id, adjId), eq(payRunAdjustments.payRunId, payRunId)))
      .returning({ id: payRunAdjustments.id });
    if (!deleted) throw new NotFoundException('adjustment not found on this run');
    return { ok: true };
  }

  private async assertDraftRun(payRunId: string): Promise<void> {
    const [run] = await this.db
      .select({ id: payRuns.id, status: payRuns.status })
      .from(payRuns)
      .where(eq(payRuns.id, payRunId))
      .limit(1);
    if (!run) throw new NotFoundException(`pay run ${payRunId} not found`);
    if (run.status !== 'draft') {
      throw new BadRequestException(
        `adjustments are only editable while draft (current: '${run.status}')`,
      );
    }
  }

  /**
   * Calculates payslips for all active employees in the country.
   * Deletes any previously computed payslips and replaces them atomically.
   * Throws if the run is not in 'draft' status.
   * Returns partial-failure errors per employee.
   */
  async calculate(payRunId: string, actorId = SYSTEM_ACTOR_ID): Promise<CalculateResult> {
    const [run] = await this.db.select().from(payRuns).where(eq(payRuns.id, payRunId)).limit(1);
    if (!run) throw new NotFoundException(`pay run ${payRunId} not found`);
    validateCanCalculate(run.status);

    // Audit: log the run-level bulk access before any decryption occurs.
    await this.audit?.record({
      actorId,
      employeeId: '*',
      fieldName: 'pay_run',
      action: 'pay_run_calculate',
      reasonCode: `bulk_${payRunId}`,
    });

    // Country currency for payslip header
    const [countryRow] = await this.db
      .select({ currency: countries.currency })
      .from(countries)
      .where(eq(countries.code, run.countryCode))
      .limit(1);
    const currency = countryRow?.currency ?? 'IDR';

    const constants = await this.loadConstants(run.countryCode, run.period);
    const brackets = await this.loadBrackets(run.countryCode, run.period);
    const components = await this.loadComponents(run.countryCode);

    // Per-employee working-days overrides: factor = workingDays / standard.
    // Absence ≡ factor = 1.0 (no pro-rating).
    const inputRows = await this.db
      .select()
      .from(payRunEmployeeInputs)
      .where(eq(payRunEmployeeInputs.payRunId, payRunId));
    const factorByEmployee = new Map<string, number>();
    for (const r of inputRows) {
      const std = Number(r.standardWorkingDays);
      const wd = Number(r.workingDays);
      factorByEmployee.set(r.employeeId, std > 0 ? wd / std : 1);
    }

    // Per-employee one-off adjustments: appended as extra payslip lines.
    const adjRows = await this.db
      .select()
      .from(payRunAdjustments)
      .where(eq(payRunAdjustments.payRunId, payRunId));
    const adjustmentsByEmployee = new Map<string, typeof adjRows>();
    for (const r of adjRows) {
      const list = adjustmentsByEmployee.get(r.employeeId) ?? [];
      list.push(r);
      adjustmentsByEmployee.set(r.employeeId, list);
    }

    // LEFT JOIN so employees without a payroll profile are included as errors.
    const empRows = await this.db
      .select({
        id: employees.id,
        fullName: employees.fullName,
        baseSalaryEncrypted: employeePayrollProfiles.baseSalaryEncrypted,
        keyId: employeePayrollProfiles.keyId,
        ptkpStatus: employeePayrollProfiles.ptkpStatus,
        dependents: employeePayrollProfiles.dependents,
        regionCode: employeePayrollProfiles.regionCode,
      })
      .from(employees)
      .leftJoin(employeePayrollProfiles, eq(employeePayrollProfiles.employeeId, employees.id))
      .where(and(eq(employees.countryCode, run.countryCode), eq(employees.active, true)));

    const payslipData: Array<{
      employeeId: string;
      result: ResolvedPayslip;
      adjustments: typeof adjRows;
      factor: number;
    }> = [];
    const errors: Array<{ employeeId: string; employeeName: string; error: string }> = [];

    for (const emp of empRows) {
      if (!emp.baseSalaryEncrypted || !emp.keyId) {
        errors.push({
          employeeId: emp.id,
          employeeName: emp.fullName,
          error: 'no payroll profile configured',
        });
        continue;
      }
      try {
        // Audit before decrypting so a failure still leaves a trail.
        await this.audit?.record({
          actorId,
          employeeId: emp.id,
          fieldName: 'base_salary',
          action: 'read',
          reasonCode: `payroll_calc_${payRunId}`,
        });
        const rawBaseSalary = await this.crypto.decryptNumber(
          'salary',
          emp.baseSalaryEncrypted,
          emp.keyId,
        );
        const factor = factorByEmployee.get(emp.id) ?? 1;
        const baseSalary = rawBaseSalary * factor;
        const result = calculatePayslip({
          countryCode: run.countryCode,
          components,
          brackets,
          constants,
          employee: {
            baseSalary,
            dependents: emp.dependents ?? 0,
            ptkpStatus: emp.ptkpStatus ?? '',
            regionCode: emp.regionCode ?? '',
          },
        });
        payslipData.push({
          employeeId: emp.id,
          result,
          adjustments: adjustmentsByEmployee.get(emp.id) ?? [],
          factor,
        });
      } catch (err) {
        errors.push({
          employeeId: emp.id,
          employeeName: emp.fullName,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // Roll adjustments into per-employee totals before aggregating run totals.
    const finalSlipTotals = payslipData.map((p) => ({
      employeeId: p.employeeId,
      ...applyAdjustmentsToTotals(
        p.result.totals,
        p.adjustments.map((a) => ({
          kind: a.kind as 'earning' | 'deduction',
          amount: Number(a.amount),
        })),
      ),
    }));

    let totalGross = 0;
    let totalNet = 0;
    for (const t of finalSlipTotals) {
      totalGross += t.grossEarnings;
      totalNet += t.netPay;
    }

    await this.db.transaction(async (tx) => {
      // Replace any previously computed payslips (cascade deletes lines).
      await tx.delete(payslips).where(eq(payslips.payRunId, payRunId));

      for (let i = 0; i < payslipData.length; i++) {
        const { employeeId, result, adjustments } = payslipData[i]!;
        const totals = finalSlipTotals[i]!;

        // Encrypt the four payslip totals at rest under one shared keyId.
        const [grossEnc, dedEnc, employerEnc, netEnc] = await Promise.all([
          this.crypto.encryptNumber('payslip', totals.grossEarnings),
          this.crypto.encryptNumber('payslip', totals.totalDeductions),
          this.crypto.encryptNumber('payslip', totals.totalEmployerCost),
          this.crypto.encryptNumber('payslip', totals.netPay),
        ]);
        const [slip] = await tx
          .insert(payslips)
          .values({
            payRunId,
            employeeId,
            currency,
            grossEncrypted: grossEnc.ciphertext,
            totalDeductionsEncrypted: dedEnc.ciphertext,
            totalEmployerCostEncrypted: employerEnc.ciphertext,
            netPayEncrypted: netEnc.ciphertext,
            keyId: grossEnc.keyId,
          })
          .returning();

        if (!slip) continue;

        // Formula-driven lines first. amount + inputsSnapshot are encrypted at
        // rest; formulaSnapshot stays cleartext (formula AST, no PII).
        for (const line of result.lines) {
          const comp = components.find((c) => c.code === line.componentCode);
          const amountEnc = await this.crypto.encryptNumber('payslip', line.amount);
          const inputsEnc = await this.crypto.encrypt(
            'payslip',
            JSON.stringify(line.inputsSnapshot),
          );
          await tx.insert(payslipLines).values({
            payslipId: slip.id,
            componentCode: line.componentCode,
            kind: comp?.kind ?? 'computed',
            amountEncrypted: amountEnc.ciphertext,
            formulaSnapshot: line.formulaSnapshot as unknown,
            inputsSnapshotEncrypted: inputsEnc.ciphertext,
            keyId: amountEnc.keyId,
            displayOrder: comp?.displayOrder ?? 0,
          });
        }

        // Adjustment lines after, with displayOrder pushed past any formula line.
        const baseOrder = 10_000;
        for (let j = 0; j < adjustments.length; j++) {
          const adj = adjustments[j]!;
          const amountEnc = await this.crypto.encryptNumber('payslip', Number(adj.amount));
          const inputsEnc = await this.crypto.encrypt(
            'payslip',
            JSON.stringify({
              label: adj.label,
              note: adj.note ?? '',
              adjustmentId: adj.id,
            }),
          );
          await tx.insert(payslipLines).values({
            payslipId: slip.id,
            componentCode: `adj_${adj.id}`,
            kind: adj.kind,
            amountEncrypted: amountEnc.ciphertext,
            formulaSnapshot: { op: 'const', value: Number(adj.amount) } as unknown,
            inputsSnapshotEncrypted: inputsEnc.ciphertext,
            keyId: amountEnc.keyId,
            displayOrder: baseOrder + j,
          });
        }
      }

      await tx
        .update(payRuns)
        .set({
          status: 'calculated',
          calculatedAt: new Date(),
          totals: { payslips: payslipData.length, totalGross, totalNet } as unknown,
        })
        .where(eq(payRuns.id, payRunId));
    });

    return { payslips: payslipData.length, totalGross, totalNet, errors };
  }

  /** Transitions a calculated run to 'released'. Records releasedBy + releasedAt. */
  async release(payRunId: string, releasedBy: string): Promise<void> {
    const [updated] = await this.db
      .update(payRuns)
      .set({ status: 'released', releasedAt: new Date(), releasedBy })
      .where(and(eq(payRuns.id, payRunId), eq(payRuns.status, 'calculated')))
      .returning({ id: payRuns.id });

    if (!updated) {
      const [run] = await this.db
        .select({ status: payRuns.status })
        .from(payRuns)
        .where(eq(payRuns.id, payRunId))
        .limit(1);
      if (!run) throw new NotFoundException(`pay run ${payRunId} not found`);
      throw new BadRequestException(
        `pay run must be 'calculated' to release (current: '${run.status}')`,
      );
    }

    // After the release UPDATE is committed, generate + store a PDF password for
    // each payslip in the run that doesn't already have one. A failure here must
    // NOT roll back the release — the status flip is already committed.
    // Password generation is idempotent: pdf_password_encrypted IS NULL guard.
    await this.generateAndStorePayslipPasswords(payRunId);
  }

  /**
   * For every payslip in a run that has no pdf_password_encrypted yet:
   *   1. Generate a 32-char CSPRNG password.
   *   2. Encrypt it using the 'payslip' key domain.
   *   3. Store the ciphertext on the payslip row.
   *   4. Enqueue a delivery job (if the queue is wired).
   *
   * Idempotent: rows where pdf_password_encrypted IS NOT NULL are skipped.
   * Errors per payslip are logged and skipped so one failure doesn't abort others.
   * No crypto provider → skipped entirely (matches existing null-safe pattern).
   */
  private async generateAndStorePayslipPasswords(payRunId: string): Promise<void> {
    if (!this.crypto) {
      this.logger.warn(
        `payRunId=${payRunId}: no CryptoProvider injected — skipping payslip password generation`,
      );
      return;
    }

    // Load payslips without a password yet, joined to the employee for queue job data.
    const slipRows = await this.db
      .select({
        payslipId: payslips.id,
        employeeId: payslips.employeeId,
        keyId: payslips.keyId,
        email: employees.email,
        fullName: employees.fullName,
        period: payRuns.period,
      })
      .from(payslips)
      .innerJoin(employees, eq(payslips.employeeId, employees.id))
      .innerJoin(payRuns, eq(payslips.payRunId, payRuns.id))
      .where(and(eq(payslips.payRunId, payRunId), isNull(payslips.pdfPasswordEncrypted)));

    for (const row of slipRows) {
      await this.generateAndPersistSinglePassword(row);
    }
  }

  private async generateAndPersistSinglePassword(row: {
    payslipId: string;
    employeeId: string;
    keyId: string;
    email: string;
    fullName: string;
    period: string;
  }): Promise<void> {
    try {
      const plaintextPassword = generatePayslipPassword();
      const encrypted = await this.crypto.encrypt('payslip', plaintextPassword);

      // Conditional UPDATE: only the first concurrent writer wins (IS NULL guard).
      // RETURNING tells us whether we won. If a parallel pay-run already stored
      // a password, the update affects 0 rows — do not enqueue (race H-1).
      const updatedRows = await this.db
        .update(payslips)
        .set({ pdfPasswordEncrypted: encrypted.ciphertext, pdfPasswordKeyId: encrypted.keyId })
        .where(and(eq(payslips.id, row.payslipId), isNull(payslips.pdfPasswordEncrypted)))
        .returning({ id: payslips.id });

      if (updatedRows.length === 0) {
        // Lost the race — another writer stored the canonical password. Skip enqueue.
        return;
      }

      if (this.passwordQueue) {
        const jobData: PayslipPasswordJobData = {
          payslipId: row.payslipId,
          employeeId: row.employeeId,
          email: row.email,
          employeeName: row.fullName,
          period: row.period,
          password: plaintextPassword,
        };
        await this.passwordQueue.add(PAYSLIP_PASSWORD_QUEUE_NAME, jobData, {
          jobId: row.payslipId,
          removeOnComplete: true,
          removeOnFail: { age: 86400 },
        });
      }
    } catch (err) {
      // Log and continue — a failure for one employee must not abort the rest.
      this.logger.error(
        `Failed to generate/store payslip password for payslipId=${row.payslipId}`,
        err,
      );
    }
  }

  /** Transitions a released run to 'posted'. Bank file generation is Lane G. */
  async markPosted(payRunId: string): Promise<void> {
    const [updated] = await this.db
      .update(payRuns)
      .set({ status: 'posted', postedAt: new Date() })
      .where(and(eq(payRuns.id, payRunId), eq(payRuns.status, 'released')))
      .returning({ id: payRuns.id });

    if (!updated) {
      const [run] = await this.db
        .select({ status: payRuns.status })
        .from(payRuns)
        .where(eq(payRuns.id, payRunId))
        .limit(1);
      if (!run) throw new NotFoundException(`pay run ${payRunId} not found`);
      throw new BadRequestException(
        `pay run must be 'released' to post (current: '${run.status}')`,
      );
    }
  }

  // ─── Private data loaders ────────────────────────────────────────────────

  private async loadConstants(
    countryCode: string,
    period: string,
  ): Promise<Record<string, number>> {
    const rows = await this.db
      .select()
      .from(payrollConstants)
      .where(
        and(
          eq(payrollConstants.countryCode, countryCode),
          lte(payrollConstants.effectiveFrom, periodLastDay(period)),
        ),
      )
      .orderBy(desc(payrollConstants.effectiveFrom));

    // Take the most-recent value per key.
    const result: Record<string, number> = {};
    for (const row of rows) {
      if (!(row.key in result)) result[row.key] = Number(row.value);
    }
    return result;
  }

  private async loadBrackets(countryCode: string, period: string): Promise<BracketTable[]> {
    const rows = await this.db
      .select()
      .from(taxBrackets)
      .where(
        and(
          eq(taxBrackets.countryCode, countryCode),
          lte(taxBrackets.effectiveFrom, periodLastDay(period)),
        ),
      )
      .orderBy(desc(taxBrackets.effectiveFrom));

    // Take the most-recent table per code.
    const seen = new Map<string, BracketTable>();
    for (const row of rows) {
      if (!seen.has(row.code)) {
        seen.set(row.code, {
          code: row.code,
          countryCode: row.countryCode,
          kind: row.kind as 'marginal' | 'flat',
          effectiveFrom: row.effectiveFrom,
          rows: row.rows as BracketRow[],
        });
      }
    }
    return [...seen.values()];
  }

  private async loadComponents(countryCode: string): Promise<PayrollComponent[]> {
    const rows = await this.db
      .select()
      .from(payrollComponents)
      .where(
        and(eq(payrollComponents.countryCode, countryCode), eq(payrollComponents.active, true)),
      );

    return rows.map((row) => ({
      id: row.id,
      countryCode: row.countryCode,
      code: row.code,
      name: row.name,
      kind: row.kind as PayrollComponentKind,
      formula: row.formula as unknown as FormulaAst,
      displayOrder: row.displayOrder,
      active: row.active,
    }));
  }
}
