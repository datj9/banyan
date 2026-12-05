/**
 * Canonical list of currencies supported by the reimbursement multi-currency
 * feature (HR-13 scope: IDR, USD, VND).
 *
 * Mirrors REIMBURSEMENT_CURRENCIES in apps/api/src/hr/fx-converter.ts.
 * Keep both in sync — the API rejects any currency not in this list.
 */
export const REIMBURSEMENT_CURRENCIES = ['IDR', 'USD', 'VND'] as const;
export type ReimbursementCurrency = (typeof REIMBURSEMENT_CURRENCIES)[number];
