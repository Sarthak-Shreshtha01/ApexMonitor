import nodemailer from 'nodemailer';
import { config } from '@config';
import { PermanentDeliveryError } from '@shared/outbox/outbox';

/** A plain-text email. Account emails carry one link each; nothing needs HTML. */
export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export interface MailTransport {
  readonly kind: 'smtp' | 'log' | 'disabled';
  send(mail: Mail): Promise<void>;
}

/** Sends through the SMTP server in SMTP_URL. Failures throw, so the outbox retries. */
export function smtpTransport(url: string, from: string): MailTransport {
  const transporter = nodemailer.createTransport(url);
  return {
    kind: 'smtp',
    async send(mail) {
      await transporter.sendMail({ from, to: mail.to, subject: mail.subject, text: mail.text });
    },
  };
}

/** Development without SMTP: print the email (links included) so the flow can be followed. */
export function logTransport(write: (line: string) => void = (line) => console.info(line)): MailTransport {
  return {
    kind: 'log',
    async send(mail) {
      write(`📧 [Mail] To: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}\n`);
    },
  };
}

/**
 * Production without SMTP: refuse, without logging the body (it holds single-use links that
 * must not end up in log storage). The outbox marks the row failed, which is visible to operators.
 */
export function disabledTransport(): MailTransport {
  return {
    kind: 'disabled',
    async send(mail) {
      throw new PermanentDeliveryError(`Email to ${mail.to} not sent: SMTP_URL is not configured`);
    },
  };
}

export function transportFor(c: { SMTP_URL?: string; MAIL_FROM: string; NODE_ENV: string }): MailTransport {
  if (c.SMTP_URL) return smtpTransport(c.SMTP_URL, c.MAIL_FROM);
  return c.NODE_ENV === 'production' ? disabledTransport() : logTransport();
}

let transport: MailTransport | undefined;

export function getMailTransport(): MailTransport {
  transport ??= transportFor(config);
  return transport;
}

/** Tests swap the transport to capture what would be sent. */
export function setMailTransport(next: MailTransport | undefined): void {
  transport = next;
}
