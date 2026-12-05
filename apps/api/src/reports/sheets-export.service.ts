import { Injectable, Logger } from '@nestjs/common';
import { google } from 'googleapis';
import type { ClaimAggregation } from '@/reports/aggregate.service';

export interface ExportRow {
  employee: string;
  vendor: string;
  date: string;
  amount: number;
  currency: string;
  category: string;
  status: string;
  payoutAmount: string | number | null;
  payoutCurrency: string | null;
}

@Injectable()
export class SheetsExportService {
  private readonly logger = new Logger(SheetsExportService.name);

  toRows(agg: ClaimAggregation): ExportRow[] {
    return agg.claims.map((c) => ({
      employee: c.employeeName,
      vendor: c.vendor ?? '',
      date: c.claimDate ?? '',
      amount: c.amount,
      currency: c.currency,
      category: c.category,
      status: c.status,
      payoutAmount: c.payoutAmount != null ? Number(c.payoutAmount) : null,
      payoutCurrency: c.payoutCurrency,
    }));
  }

  toCsv(rows: ExportRow[]): string {
    const header = [
      'Employee',
      'Vendor',
      'Date',
      'Amount',
      'Currency',
      'Category',
      'Status',
      'Payout Amount',
      'Payout Currency',
    ].join(',');
    const lines = rows.map((r) =>
      [
        r.employee,
        r.vendor,
        r.date,
        r.amount,
        r.currency,
        r.category,
        r.status,
        r.payoutAmount ?? '',
        r.payoutCurrency ?? '',
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(','),
    );
    return [header, ...lines].join('\n');
  }

  async appendToSheet(
    rows: ExportRow[],
    spreadsheetId: string,
    accessToken: string,
  ): Promise<void> {
    const oauth = new google.auth.OAuth2();
    oauth.setCredentials({ access_token: accessToken });
    const sheets = google.sheets({ version: 'v4', auth: oauth });

    const values: (string | number)[][] = [
      [
        'Employee',
        'Vendor',
        'Date',
        'Amount',
        'Currency',
        'Category',
        'Status',
        'Payout Amount',
        'Payout Currency',
      ],
      ...rows.map((r) => [
        r.employee,
        r.vendor,
        r.date,
        r.amount,
        r.currency,
        r.category,
        r.status,
        r.payoutAmount ?? '',
        r.payoutCurrency ?? '',
      ]),
    ];

    await sheets.spreadsheets.values.append({
      spreadsheetId,
      range: 'Claims!A1',
      valueInputOption: 'USER_ENTERED',
      requestBody: { values },
    });
  }

  // True if the env is configured for Sheets export. Otherwise the controller
  // must fall back to CSV.
  hasSheetsConfig(): boolean {
    return Boolean(process.env.GOOGLE_SHEETS_ID && process.env.GOOGLE_SHEETS_ACCESS_TOKEN);
  }
}
