import {
  Injectable,
  BadRequestException,
  ServiceUnavailableException,
  Inject,
} from '@nestjs/common';
import { type FlexibleSchema } from 'ai';
import { z } from 'zod';
import * as XLSX from 'xlsx-js-style';
import { ilike } from 'drizzle-orm';
import { LlmService } from '@/llm/llm.service';
import { DB, type Db } from '@/db/db.module';
import { costCenters, employees as employeesTable, jobGrades, countries } from '@/db/schema';

// Fields the import target. `email` is the only hard requirement; everything
// else has either a default or a sensible null. `costCenterName` and
// `managerEmail` are resolved to IDs server-side at commit time.
export const IMPORT_FIELDS = [
  'email',
  'fullName',
  'employeeCode',
  'jobGrade',
  'title',
  'employmentStatus',
  'costCenterName',
  'managerEmail',
  'joinDate',
  'probationEndDate',
  'countryCode',
  'salaryCurrency',
  'phone',
  'gender',
  'dateOfBirth',
  'placeOfBirth',
  'hometown',
  'religion',
  'lastEducation',
  'idCardAddress',
  'residentialAddress',
  'bankAccountHolderName',
  'salaryBasis',
  'bpjsKesehatanNo',
  'bpjsKetenagakerjaanNo',
  'emergencyContactName',
  'emergencyContactNumber',
  'emergencyContactRelation',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

const SAMPLE_ROW_LIMIT = 3;
const PARSE_ROW_LIMIT = 1000;

// Azure OpenAI's strict structured-output mode (used by OpenRouter for openai/*
// models) rejects schemas that emit `additionalProperties: <schema>` — which is
// exactly what `z.record(z.string(), ...)` produces. Strict mode also requires
// every property listed in `properties` to appear in `required`. We therefore
// build the mapping schema per call with the *actual* parsed headers as fixed
// keys, giving an Azure-strict-clean shape: `{ mapping: { [h1]: enum, ... } }`.
const TARGET_VALUES = [...IMPORT_FIELDS, 'ignore'] as const;
type TargetValue = (typeof TARGET_VALUES)[number];

export interface ImportMapping {
  mapping: Record<string, TargetValue>;
  confidence: number;
}

export function buildMappingSchemaFor(headers: string[]) {
  const targetEnum = z.enum(TARGET_VALUES as unknown as [string, ...string[]]);
  const mappingShape: Record<string, typeof targetEnum> = {};
  for (const header of headers) mappingShape[header] = targetEnum;
  return z.object({
    mapping: z.object(mappingShape),
    confidence: z.number().min(0).max(1),
  });
}

export interface ParsedSheet {
  headers: string[];
  rows: Record<string, string>[];
}

export const EMPLOYMENT_STATUSES_LIST = [
  'permanent',
  'probation',
  'contract_1',
  'contract_2',
  'contract_3',
  'contract_4',
  'contract_5',
  'internship',
] as const satisfies readonly string[];
export const EMPLOYMENT_STATUSES = new Set<string>(EMPLOYMENT_STATUSES_LIST);
type EmploymentStatus =
  | 'permanent'
  | 'probation'
  | 'contract_1'
  | 'contract_2'
  | 'contract_3'
  | 'contract_4'
  | 'contract_5'
  | 'internship';

export interface ValidationCaches {
  costCenterCache: Map<string, string>;
  jobGradeCache: Set<string>;
  countryCache: Set<string>;
  costCenterNames: string[];
  salaryCurrencies: string[];
}

// Sample row for the import template - used as example data for HR
export const IMPORT_TEMPLATE_SAMPLE_ROW: Record<ImportField, string> = {
  email: 'jane.doe@example.com',
  fullName: 'Jane Doe',
  employeeCode: 'RKS-ABC123',
  jobGrade: 'associate',
  title: 'Backend Engineer',
  employmentStatus: 'permanent',
  costCenterName: 'Engineering',
  managerEmail: 'manager@example.com',
  joinDate: '2026-01-15',
  probationEndDate: '2026-04-15',
  countryCode: 'ID',
  salaryCurrency: 'IDR',
  phone: '+62 812 3456 7890',
  gender: 'M',
  dateOfBirth: '1990-01-15',
  placeOfBirth: 'Jakarta',
  hometown: 'Bandung',
  religion: 'Islam',
  lastEducation: 'S1',
  idCardAddress: 'Jl. Sudirman No. 1, Jakarta Pusat',
  residentialAddress: 'Jl. Gatot Subroto No. 10, Jakarta Selatan',
  bankAccountHolderName: 'Jane Doe',
  salaryBasis: 'gross',
  bpjsKesehatanNo: '0001234567890',
  bpjsKetenagakerjaanNo: '13000000000001',
  emergencyContactName: 'John Doe',
  emergencyContactNumber: '+62 812 9876 5432',
  emergencyContactRelation: 'spouse',
};

/**
 * Build an XLSX workbook for employee import template with dropdown validation.
 * Uses a hidden "Lists" sheet to store validation values for data validation.
 */
export function buildEmployeesImportTemplateWorkbook(caches: ValidationCaches): Buffer {
  const workbook = XLSX.utils.book_new();

  // Build the main Employees sheet data
  const headers = [...IMPORT_FIELDS];
  const sampleRow = IMPORT_TEMPLATE_SAMPLE_ROW;
  const sampleRowData = headers.map((field) => sampleRow[field]);

  const employeesData = [headers, sampleRowData];
  const employeesSheet = XLSX.utils.aoa_to_sheet(employeesData);

  // Bold the header row
  const headerRange = XLSX.utils.decode_range(employeesSheet['!ref'] ?? 'A1');
  for (let colIndex = headerRange.s.c; colIndex <= headerRange.e.c; colIndex++) {
    const cellRef = XLSX.utils.encode_cell({ r: 0, c: colIndex });
    const cell = employeesSheet[cellRef];
    if (cell) {
      cell.s = { font: { bold: true } };
    }
  }

  // Add data validations for predefined fields
  // Column indices: email=0(A), fullName=1(B), employeeCode=2(C), jobGrade=3(D), title=4(E),
  // employmentStatus=5(F), costCenterName=6(G), managerEmail=7(H), joinDate=8(I),
  // probationEndDate=9(J), countryCode=10(K), salaryCurrency=11(L), phone=12(M)
  const dataValidations: Record<string, unknown>[] = [];

  // jobGrade (column D = index 3)
  if (caches.jobGradeCache.size > 0) {
    const jobGradesList = Array.from(caches.jobGradeCache).sort();
    dataValidations.push({
      type: 'list',
      formula1: 'Lists!$A$2:$A$' + (jobGradesList.length + 1),
      sqref: 'D2:D1001',
      allowBlank: true,
    });
  }

  // employmentStatus (column F = index 5)
  const employmentStatuses = [...EMPLOYMENT_STATUSES_LIST];
  dataValidations.push({
    type: 'list',
    formula1: 'Lists!$B$2:$B$' + (employmentStatuses.length + 1),
    sqref: 'F2:F1001',
    allowBlank: true,
  });

  // costCenterName (column G = index 6)
  if (caches.costCenterNames.length > 0) {
    const costCenterNamesList = [...caches.costCenterNames].sort();
    dataValidations.push({
      type: 'list',
      formula1: 'Lists!$C$2:$C$' + (costCenterNamesList.length + 1),
      sqref: 'G2:G1001',
      allowBlank: true,
    });
  }

  // countryCode (column K = index 10)
  if (caches.countryCache.size > 0) {
    const countries = Array.from(caches.countryCache).sort();
    dataValidations.push({
      type: 'list',
      formula1: 'Lists!$D$2:$D$' + (countries.length + 1),
      sqref: 'K2:K1001',
      allowBlank: true,
    });
  }

  // salaryCurrency (column L = index 11)
  if (caches.salaryCurrencies.length > 0) {
    const currencies = [...caches.salaryCurrencies].sort();
    dataValidations.push({
      type: 'list',
      formula1: 'Lists!$E$2:$E$' + (currencies.length + 1),
      sqref: 'L2:L1001',
      allowBlank: true,
    });
  }

  employeesSheet['!dataValidation'] = dataValidations;

  XLSX.utils.book_append_sheet(workbook, employeesSheet, 'Employees');

  // Create hidden Lists sheet with validation values
  const listsData: (string | number)[][] = [
    ['JobGrades', 'EmploymentStatus', 'CostCenters', 'Countries', 'Currencies'],
  ];

  // Add job grades
  const jobGradesList = Array.from(caches.jobGradeCache).sort();
  const maxRows = Math.max(
    jobGradesList.length,
    employmentStatuses.length,
    caches.costCenterNames.length,
    caches.countryCache.size,
    caches.salaryCurrencies.length,
  );

  for (let i = 0; i < maxRows; i++) {
    const row: (string | number)[] = [
      jobGradesList[i] ?? '',
      employmentStatuses[i] ?? '',
      caches.costCenterNames.sort()[i] ?? '',
      Array.from(caches.countryCache).sort()[i] ?? '',
      caches.salaryCurrencies.sort()[i] ?? '',
    ];
    listsData.push(row);
  }

  const listsSheet = XLSX.utils.aoa_to_sheet(listsData);

  XLSX.utils.book_append_sheet(workbook, listsSheet, 'Lists');

  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  return buffer;
}

export interface ValidateRowInput {
  email?: string;
  fullName?: string;
  employeeCode?: string;
  jobGrade?: string;
  title?: string;
  employmentStatus?: string;
  costCenterName?: string;
  managerEmail?: string;
  joinDate?: string;
  probationEndDate?: string;
  countryCode?: string;
  salaryCurrency?: string;
  phone?: string;
  gender?: string;
  dateOfBirth?: string;
  placeOfBirth?: string;
  hometown?: string;
  religion?: string;
  lastEducation?: string;
  idCardAddress?: string;
  residentialAddress?: string;
  bankAccountHolderName?: string;
  salaryBasis?: string;
  bpjsKesehatanNo?: string;
  bpjsKetenagakerjaanNo?: string;
  emergencyContactName?: string;
  emergencyContactNumber?: string;
  emergencyContactRelation?: string;
}

export interface ValidateRowResult {
  cellErrors: Partial<Record<ImportField, string>>;
  normalized: {
    jobGrade?: string;
    employmentStatus?: EmploymentStatus;
    countryCode?: string;
    managerId?: string;
    costCenterId?: string;
    joinDate?: string;
    probationEndDate?: string;
  };
}

@Injectable()
export class EmployeesImportService {
  constructor(
    @Inject(LlmService) private readonly llm: LlmService,
    @Inject(DB) private readonly db: Db,
  ) {}

  parseSpreadsheet(buffer: Buffer, originalName: string): ParsedSheet {
    let workbook: XLSX.WorkBook;
    try {
      workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'unknown';
      throw new BadRequestException(`Failed to parse "${originalName}": ${msg}`);
    }

    const sheetName = workbook.SheetNames[0];
    if (!sheetName) throw new BadRequestException('Workbook has no sheets');
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) throw new BadRequestException('Workbook has no sheets');

    const rawRows: unknown[][] = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      raw: false,
      defval: '',
      blankrows: false,
    });
    if (rawRows.length < 2) {
      throw new BadRequestException('Spreadsheet must have a header row plus at least one row');
    }

    const headerRow = rawRows[0] as unknown[];
    const headers = headerRow.map((h, i) => {
      const s = String(h ?? '').trim();
      return s.length > 0 ? s : `col_${i + 1}`;
    });
    const seenHeaders = new Set<string>();
    const dedupedHeaders = headers.map((h) => {
      let candidate = h;
      let n = 2;
      while (seenHeaders.has(candidate)) candidate = `${h} (${n++})`;
      seenHeaders.add(candidate);
      return candidate;
    });

    const dataRows = rawRows.slice(1, 1 + PARSE_ROW_LIMIT).map((row) => {
      const out: Record<string, string> = {};
      dedupedHeaders.forEach((h, i) => {
        const cell = row[i];
        if (cell instanceof Date) out[h] = cell.toISOString();
        else out[h] = cell == null ? '' : String(cell).trim();
      });
      return out;
    });

    return { headers: dedupedHeaders, rows: dataRows };
  }

  async mapColumns(actorId: string, parsed: ParsedSheet): Promise<ImportMapping> {
    if (parsed.headers.length === 0) {
      throw new BadRequestException('No headers detected in spreadsheet');
    }
    if (!process.env.LLM_API_KEY) {
      throw new ServiceUnavailableException(
        'AI column mapping unavailable: set LLM_API_KEY on the API',
      );
    }

    const sample = parsed.rows.slice(0, SAMPLE_ROW_LIMIT);
    const prompt = buildPrompt(parsed.headers, sample);

    const schema = buildMappingSchemaFor(
      parsed.headers,
    ) as unknown as FlexibleSchema<ImportMapping>;
    const { object } = await this.llm.runObjectFast<ImportMapping>(actorId, {
      schema,
      prompt,
    });

    // Force every detected header to appear in mapping (default to "ignore")
    // so the UI can render a row per column even if the LLM omitted some.
    const filled: Record<string, ImportField | 'ignore'> = {};
    for (const h of parsed.headers) {
      const v = object.mapping[h];
      filled[h] = v && IMPORT_FIELDS.includes(v as ImportField) ? (v as ImportField) : 'ignore';
    }
    return { mapping: filled, confidence: object.confidence };
  }

  async loadValidationCaches(): Promise<ValidationCaches> {
    const [costCenterRows, jobGradeRows, countryRows] = await Promise.all([
      this.db.select().from(costCenters),
      this.db.select({ code: jobGrades.code }).from(jobGrades),
      this.db.select({ code: countries.code, currency: countries.currency }).from(countries),
    ]);

    const costCenterCache = new Map<string, string>();
    for (const row of costCenterRows) {
      costCenterCache.set(normalizeString(row.name), row.id);
    }

    const costCenterNames = costCenterRows.map((r) => r.name);
    const jobGradeCache = new Set(jobGradeRows.map((r) => r.code));
    const countryCache = new Set(countryRows.map((r) => r.code));
    const salaryCurrencies = [...new Set(countryRows.map((r) => r.currency))];

    return { costCenterCache, jobGradeCache, countryCache, costCenterNames, salaryCurrencies };
  }

  async validateRow(row: ValidateRowInput, caches: ValidationCaches): Promise<ValidateRowResult> {
    const cellErrors: Partial<Record<ImportField, string>> = {};
    const normalized: ValidateRowResult['normalized'] = {};

    const email = (row.email ?? '').trim().toLowerCase();
    if (!email) {
      cellErrors.email = 'email required';
    }

    if (row.jobGrade) {
      const normalizedGrade = row.jobGrade
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_');
      if (!caches.jobGradeCache.has(normalizedGrade)) {
        cellErrors.jobGrade = `unknown jobGrade "${row.jobGrade}"`;
      } else {
        normalized.jobGrade = normalizedGrade;
      }
    }

    if (row.employmentStatus) {
      const normalizedStatus = row.employmentStatus
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_');
      if (!EMPLOYMENT_STATUSES.has(normalizedStatus)) {
        cellErrors.employmentStatus = `unknown employmentStatus "${row.employmentStatus}"`;
      } else {
        normalized.employmentStatus = normalizedStatus as EmploymentStatus;
      }
    }

    if (row.countryCode) {
      const normalizedCountry = row.countryCode.trim().toUpperCase();
      if (!caches.countryCache.has(normalizedCountry)) {
        cellErrors.countryCode = `unknown countryCode "${row.countryCode}"`;
      } else {
        normalized.countryCode = normalizedCountry;
      }
    }

    if (row.costCenterName) {
      const costCenterId = caches.costCenterCache.get(normalizeString(row.costCenterName));
      if (!costCenterId) {
        cellErrors.costCenterName = `unknown costCenter "${row.costCenterName}"`;
      } else {
        normalized.costCenterId = costCenterId;
      }
    }

    if (row.managerEmail) {
      const managerEmailNormalized = row.managerEmail.trim().toLowerCase();
      const [manager] = await this.db
        .select({ id: employeesTable.id })
        .from(employeesTable)
        .where(ilike(employeesTable.email, managerEmailNormalized))
        .limit(1);
      if (!manager) {
        cellErrors.managerEmail = `manager email not found: "${row.managerEmail}"`;
      } else {
        normalized.managerId = manager.id;
      }
    }

    if (row.joinDate) {
      const isoDate = parseDate(row.joinDate);
      if (!isoDate) {
        cellErrors.joinDate = `unparseable joinDate "${row.joinDate}"`;
      } else {
        normalized.joinDate = isoDate;
      }
    }

    if (row.probationEndDate) {
      const isoDate = parseDate(row.probationEndDate);
      if (!isoDate) {
        cellErrors.probationEndDate = `unparseable probationEndDate "${row.probationEndDate}"`;
      } else {
        normalized.probationEndDate = isoDate;
      }
    }

    return { cellErrors, normalized };
  }
}

function buildPrompt(headers: string[], sampleRows: Record<string, string>[]): string {
  const headerList = headers.map((h) => `- "${h}"`).join('\n');
  const sampleJson = JSON.stringify(sampleRows, null, 2);
  const fieldHelp = IMPORT_FIELDS.map((f) => `  - ${f}: ${describeField(f)}`).join('\n');

  return `You are mapping spreadsheet columns to employee record fields for a bulk import.

Allowed target fields (with descriptions):
${fieldHelp}
  - ignore: column is irrelevant or contains data we don't import.

Spreadsheet headers:
${headerList}

Sample rows (first ${sampleRows.length}):
${sampleJson}

Return a JSON object { "mapping": { [header]: target }, "confidence": 0..1 }.
- Map each header to exactly one target (or "ignore").
- Don't invent targets that aren't in the allowed list.
- If two headers seem to map to the same target, pick the better fit and "ignore" the other.
- "confidence" is your overall confidence in the mapping (0=guess, 1=certain).`;
}

function describeField(f: ImportField): string {
  switch (f) {
    case 'email':
      return 'work email — required, used as login.';
    case 'fullName':
      return 'full name as displayed.';
    case 'employeeCode':
      return 'employee ID/code (e.g. RKS-A1B2C3). Optional — auto-generated if missing.';
    case 'jobGrade':
      return 'job grade slug: c_level, head_of_department, manager, executive, associate.';
    case 'title':
      return 'free-form job title (e.g. "Senior Backend Engineer").';
    case 'employmentStatus':
      return 'one of: permanent, probation, contract_1..5, internship.';
    case 'costCenterName':
      return 'name of department / cost center; resolved to ID server-side.';
    case 'managerEmail':
      return 'email of the line manager; resolved to manager ID server-side.';
    case 'joinDate':
      return 'first day at the company (ISO date or any parseable date).';
    case 'probationEndDate':
      return 'last day of probation (ISO date).';
    case 'countryCode':
      return 'ISO 3166-1 alpha-2 country code (e.g. ID, VN, SG).';
    case 'salaryCurrency':
      return 'ISO 4217 currency code (e.g. IDR, VND, USD).';
    case 'phone':
      return 'contact phone number.';
    case 'gender':
      return 'gender: M = Male, F = Female.';
    case 'dateOfBirth':
      return 'date of birth (YYYY-MM-DD).';
    case 'placeOfBirth':
      return 'place of birth (city/region).';
    case 'hometown':
      return 'hometown / city of origin.';
    case 'religion':
      return 'religion (e.g. Islam, Kristen, Hindu, Buddha, Katolik).';
    case 'lastEducation':
      return 'last education level (e.g. S1, S2, SMA, SMK, D3).';
    case 'idCardAddress':
      return 'address as stated on ID card (KTP).';
    case 'residentialAddress':
      return 'current residential / domicile address.';
    case 'bankAccountHolderName':
      return 'name of bank account holder.';
    case 'salaryBasis':
      return 'salary basis: gross or net.';
    case 'bpjsKesehatanNo':
      return 'BPJS Kesehatan (health insurance) number.';
    case 'bpjsKetenagakerjaanNo':
      return 'BPJS Ketenagakerjaan (employment insurance) number.';
    case 'emergencyContactName':
      return 'emergency contact full name.';
    case 'emergencyContactNumber':
      return 'emergency contact phone number.';
    case 'emergencyContactRelation':
      return 'relation to emergency contact (e.g. spouse, parent, sibling).';
  }
}

function normalizeString(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function parseDate(input: string): string | undefined {
  const trimmed = input.trim();
  if (!trimmed) return undefined;
  const d = new Date(trimmed);
  if (!Number.isNaN(d.getTime())) return d.toISOString();
  // Try DD/MM/YYYY or DD-MM-YYYY.
  const match = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (match) {
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);
    const d2 = new Date(Date.UTC(year, month - 1, day));
    if (!Number.isNaN(d2.getTime())) return d2.toISOString();
  }
  return undefined;
}
