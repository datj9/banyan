import { Logger } from '@nestjs/common';
import { Resend } from 'resend';
import type { MailProvider, OutgoingEmail, SendResult } from './mail-provider.interface';

export class ResendProvider implements MailProvider {
  private readonly logger = new Logger(ResendProvider.name);
  private readonly client: Resend;

  constructor(
    apiKey: string,
    private readonly from: string,
  ) {
    this.client = new Resend(apiKey);
  }

  async send(email: OutgoingEmail): Promise<SendResult> {
    try {
      const response = await this.client.emails.send({
        from: this.from,
        to: email.to,
        cc: email.cc,
        subject: email.subject,
        text: email.text,
        attachments: email.attachments?.map((a) => ({
          filename: a.filename,
          content: a.content,
        })),
      });
      return { ok: true, messageId: response.data?.id };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // HR-43 WS4: redact subject for sensitive emails so secrets never reach logs.
      const loggedSubject = email.sensitive ? '[REDACTED sensitive email]' : email.subject;
      this.logger.error({ err, to: email.to, subject: loggedSubject }, 'resend send failed');
      return { ok: false, error: message };
    }
  }
}
