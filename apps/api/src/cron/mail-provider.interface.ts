// apps/api/src/cron/mail-provider.interface.ts

/** Single attachment. Buffer keeps the mailer self-contained. */
export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}

export interface OutgoingEmail {
  to: string;
  cc?: string;
  subject: string;
  text: string;
  attachments?: EmailAttachment[];
  /**
   * When true, this email carries sensitive content (e.g. a payslip password).
   * Every log call MUST redact `subject` to a static label and MUST NOT log
   * any body (`text` / `html`) field — not even in error paths.
   * ISO 27001 A.12.4.1 / HR-43 WS4.
   */
  sensitive?: boolean;
}

export type SendResult = { ok: true; messageId?: string } | { ok: false; error: string };

export interface MailProvider {
  send(email: OutgoingEmail): Promise<SendResult>;
}
