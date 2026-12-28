import { Injectable, Logger } from '@nestjs/common';
import { config } from './config';

@Injectable()
export class Mailer {
  private log = new Logger('Mailer');

  /** In development the message is logged instead, so the reset flow works without a provider. */
  get enabled() {
    return Boolean(config().RESEND_API_KEY) || config().NODE_ENV !== 'production';
  }

  async send(to: string, subject: string, text: string) {
    const c = config();
    if (!c.RESEND_API_KEY) return this.log.warn(`email not configured; would send "${subject}":\n${text}`);
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      headers: { authorization: `Bearer ${c.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: c.EMAIL_FROM, to: [to], subject, text }),
    });
    if (!res.ok) throw new Error(`email provider returned HTTP ${res.status}`);
  }
}
