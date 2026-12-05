import { Injectable, Logger } from '@nestjs/common';
import type {
  MailProvider,
  OutgoingEmail,
  EmailAttachment,
  SendResult,
} from './mail-provider.interface';
import { ResendProvider } from './resend.provider';
import { SmtpProvider } from './smtp.provider';
import { EmailRecipientFilterService } from '@/notifications/email-filter.service';

// Re-export types so existing callers (`import { OutgoingEmail } from '@/cron/email.service'`) still work.
export type { OutgoingEmail, EmailAttachment, SendResult };

/**
 * Selects the active mail provider from environment variables.
 *
 * MAIL_PROVIDER=resend  → ResendProvider (requires RESEND_API_KEY)
 * MAIL_PROVIDER=smtp    → SmtpProvider   (requires SMTP_HOST; optional SMTP_PORT/SMTP_SECURE/SMTP_USER/SMTP_PASS)
 * (unset)               → dry-run mode   (logs only, no real send; backwards-compatible default)
 *
 * Legacy behaviour preserved: if MAIL_PROVIDER is unset but RESEND_API_KEY is set, Resend is used automatically.
 */
function buildProvider(from: string): MailProvider | null {
  const mailProvider = process.env.MAIL_PROVIDER ?? (process.env.RESEND_API_KEY ? 'resend' : null);

  if (mailProvider === 'resend') {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return null; // fall through to dry-run
    return new ResendProvider(apiKey, from);
  }

  if (mailProvider === 'smtp') {
    const host = process.env.SMTP_HOST;
    if (!host) return null;
    return new SmtpProvider(
      {
        host,
        port: Number(process.env.SMTP_PORT ?? 587),
        secure: process.env.SMTP_SECURE === 'true',
        auth:
          process.env.SMTP_USER && process.env.SMTP_PASS
            ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
            : undefined,
      },
      from,
    );
  }

  return null; // dry-run
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly provider: MailProvider | null;
  private readonly from: string;

  constructor(private readonly recipientFilter: EmailRecipientFilterService) {
    this.from = process.env.MAIL_FROM ?? 'HR Portal <hr@example.com>';
    this.provider = buildProvider(this.from);
  }

  async send(email: OutgoingEmail): Promise<SendResult> {
    const attachmentSummary = (email.attachments ?? []).map((a) => ({
      filename: a.filename,
      sizeBytes: a.content.length,
    }));

    // ISO 27001 A.12.4.1 / HR-43 WS4: for sensitive emails, redact the subject
    // to a static label so the password (or any other secret in the subject) is
    // never written to any log sink. Body fields are NEVER logged here regardless.
    const loggedSubject = email.sensitive ? '[REDACTED sensitive email]' : email.subject;

    // HR-44: Gate all outbound emails through the recipient filter.
    // Fail-closed: if the filter DB query throws, filterRecipients returns all blocked.
    const allRecipients = [email.to, ...(email.cc ? [email.cc] : [])];
    const { allowed, blocked } = await this.recipientFilter.filterRecipients(allRecipients);

    if (blocked.includes(email.to)) {
      // Primary recipient is suppressed — drop the entire send silently.
      this.logger.log({
        event: 'email_suppressed',
        to: email.to,
        cc: email.cc,
        subject: loggedSubject,
        reason: 'recipient_filter',
      });
      return { ok: true };
    }

    // If cc was blocked, drop it and proceed without it.
    const filteredCc = email.cc !== undefined && !allowed.includes(email.cc) ? undefined : email.cc;

    const filteredEmail: OutgoingEmail = { ...email, cc: filteredCc };

    if (!this.provider) {
      this.logger.log({
        event: 'email_dry_run',
        from: this.from,
        to: filteredEmail.to,
        cc: filteredEmail.cc,
        subject: loggedSubject,
        attachments: attachmentSummary,
      });
      return { ok: true };
    }

    return this.provider.send(filteredEmail);
  }
}
