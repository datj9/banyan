import { Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import type { MailProvider, OutgoingEmail, SendResult } from './mail-provider.interface';

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  auth?: { user: string; pass: string };
}

export class SmtpProvider implements MailProvider {
  private readonly logger = new Logger(SmtpProvider.name);
  private readonly transporter: nodemailer.Transporter;

  constructor(
    config: SmtpConfig,
    private readonly from: string,
  ) {
    this.transporter = nodemailer.createTransport(config);
  }

  async send(email: OutgoingEmail): Promise<SendResult> {
    try {
      const info = await this.transporter.sendMail({
        from: this.from,
        to: email.to,
        cc: email.cc,
        subject: email.subject,
        text: email.text,
        attachments: email.attachments?.map((a) => ({
          filename: a.filename,
          content: a.content,
          contentType: a.contentType,
        })),
      });
      return { ok: true, messageId: info.messageId as string | undefined };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // HR-43 WS4: redact subject for sensitive emails so secrets never reach logs.
      const loggedSubject = email.sensitive ? '[REDACTED sensitive email]' : email.subject;
      this.logger.error({ err, to: email.to, subject: loggedSubject }, 'smtp send failed');
      return { ok: false, error: message };
    }
  }
}
