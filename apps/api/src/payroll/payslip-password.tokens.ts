// BullMQ queue tokens for the payslip-password delivery queue.
// Mirrors the pattern in apps/api/src/recruitment/offer-delivery.tokens.ts.
//
// The queue itself and the processor are owned by the next coder (WS3).
// These tokens are defined here so PayrollRunner can optionally inject the
// queue at release time without a circular dependency.

export const PAYSLIP_PASSWORD_QUEUE = Symbol('PAYSLIP_PASSWORD_QUEUE');
export const PAYSLIP_PASSWORD_QUEUE_NAME = 'payslip-password';

/**
 * Shape of the job payload enqueued by PayrollRunner.release().
 *
 * SECURITY: `password` is the plaintext 32-char password.
 * It MUST be treated as ephemeral — stored only in the BullMQ job payload
 * (in-memory in Redis) and never written to any application log or DB column.
 * The processor reads it, emails it, then discards it.
 */
export interface PayslipPasswordJobData {
  /** UUID of the payslip row. Used as the BullMQ jobId for dedup. */
  payslipId: string;
  /** UUID of the employee who owns this payslip. */
  employeeId: string;
  /** Employee email address — delivery target. */
  email: string;
  /** Employee full name — used in the email greeting. */
  employeeName: string;
  /** Pay period string, e.g. '2026-04'. Used in the email subject. */
  period: string;
  /**
   * Plaintext payslip password.
   * NEVER persist or log this value — place it in the email body and discard.
   */
  password: string;
}
