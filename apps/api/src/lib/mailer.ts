import { randomUUID } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import { env } from '../config/env';
import { logger } from './logger';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/** What the server is actually able to do: only 'smtp' delivers real email. */
export type MailMode = 'smtp' | 'console' | 'disabled';
export const mailMode = (): MailMode => {
  if (env.MAIL_TRANSPORT === 'smtp' && env.SMTP_HOST && env.MAIL_FROM) return 'smtp';
  if (env.MAIL_TRANSPORT === 'console' && env.NODE_ENV !== 'production') return 'console';
  return 'disabled'; // smtp not fully configured, or simulated delivery in production
};

/** Simulated deliveries (console mode) kept in memory for development and tests. Never persisted. */
export const outbox: (MailMessage & { at: Date })[] = [];

const CRLF = '\r\n';

/** Strip anything that could inject headers or SMTP commands. */
const clean = (v: string) => v.replace(/[\r\n]+/g, ' ').trim();

export function buildMime(m: MailMessage, from: string) {
  const body = m.text.replace(/\r?\n/g, CRLF).replace(/^\./gm, '..'); // dot-stuffing
  const encoded = Buffer.from(clean(m.subject), 'utf8').toString('base64');
  return [
    `From: ${clean(from)}`,
    `To: ${clean(m.to)}`,
    `Subject: =?UTF-8?B?${encoded}?=`,
    `Message-ID: <${randomUUID()}@certichain>`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    'Auto-Submitted: auto-generated',
    '',
    body,
    '',
  ].join(CRLF);
}

/** Minimal SMTP client (no extra dependency): EHLO, STARTTLS, AUTH PLAIN, MAIL/RCPT/DATA. */
class Smtp {
  private buffer = '';
  private waiters: ((line: string) => void)[] = [];
  private lines: string[] = [];
  constructor(private socket: net.Socket) {
    this.attach(socket);
  }
  private attach(socket: net.Socket) {
    socket.setEncoding('utf8');
    socket.on('data', (d: string) => {
      this.buffer += d;
      let i: number;
      while ((i = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, i).replace(/\r$/, '');
        this.buffer = this.buffer.slice(i + 1);
        const w = this.waiters.shift();
        if (w) w(line);
        else this.lines.push(line);
      }
    });
  }
  private line(): Promise<string> {
    const queued = this.lines.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise((resolve) => this.waiters.push(resolve));
  }
  /** Reads a (possibly multi-line) reply and returns its code and lines */
  async reply(): Promise<{ code: number; lines: string[] }> {
    const lines: string[] = [];
    for (;;) {
      const l = await this.line();
      lines.push(l);
      if (/^\d{3} /.test(l) || /^\d{3}$/.test(l)) return { code: Number(l.slice(0, 3)), lines };
      if (!/^\d{3}-/.test(l)) return { code: 0, lines };
    }
  }
  write(s: string) {
    this.socket.write(s + CRLF);
  }
  async cmd(s: string, ok: number[]) {
    this.write(s);
    const r = await this.reply();
    if (!ok.includes(r.code)) throw new Error(`SMTP ${s.split(' ')[0]} refused (${r.code})`);
    return r;
  }
  upgrade(host: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const secure = tls.connect({
        socket: this.socket,
        servername: host,
        rejectUnauthorized: true,
      });
      secure.once('secureConnect', () => {
        this.socket = secure;
        this.attach(secure);
        resolve();
      });
      secure.once('error', reject);
    });
  }
  close() {
    this.socket.destroy();
  }
}

async function sendSmtp(m: MailMessage) {
  const host = env.SMTP_HOST!;
  const from = env.MAIL_FROM!;
  const address = (from.match(/<([^>]+)>/)?.[1] ?? from).trim();
  const implicit = env.SMTP_SECURE === 'true';
  const socket: net.Socket = implicit
    ? tls.connect({ host, port: env.SMTP_PORT, servername: host, rejectUnauthorized: true })
    : net.connect({ host, port: env.SMTP_PORT });
  socket.setTimeout(15_000, () => socket.destroy(new Error('SMTP timeout')));
  const smtp = new Smtp(socket);
  const failed = new Promise<never>((_, reject) => socket.once('error', reject));
  socket.on('error', () => undefined); // late errors after we are done must not crash the process
  const run = async () => {
    const greeting = await smtp.reply();
    if (greeting.code !== 220) throw new Error('SMTP greeting refused');
    const hello = await smtp.cmd('EHLO certichain', [250]);
    let encrypted = implicit;
    if (!implicit && hello.lines.some((l) => /STARTTLS/i.test(l))) {
      await smtp.cmd('STARTTLS', [220]);
      await smtp.upgrade(host);
      encrypted = true;
      await smtp.cmd('EHLO certichain', [250]);
    }
    if (!encrypted && env.SMTP_REQUIRE_TLS === 'true') {
      throw new Error('SMTP server offers no encryption and SMTP_REQUIRE_TLS is true');
    }
    if (env.SMTP_USER && env.SMTP_PASSWORD) {
      const plain = Buffer.from(`\0${env.SMTP_USER}\0${env.SMTP_PASSWORD}`).toString('base64');
      await smtp.cmd(`AUTH PLAIN ${plain}`, [235]);
    }
    await smtp.cmd(`MAIL FROM:<${clean(address)}>`, [250]);
    await smtp.cmd(`RCPT TO:<${clean(m.to)}>`, [250, 251]);
    await smtp.cmd('DATA', [354]);
    smtp.write(buildMime(m, from) + '.');
    const done = await smtp.reply();
    if (done.code !== 250) throw new Error(`SMTP message refused (${done.code})`);
    smtp.write('QUIT');
  };
  try {
    await Promise.race([run(), failed]);
  } finally {
    smtp.close();
  }
}

/**
 * Sends one message. Console mode only simulates delivery (nothing leaves this machine). Failures are
 * logged without credentials and reported to the caller, who must not reveal them to end users.
 */
export async function sendMail(m: MailMessage): Promise<'sent' | 'simulated' | 'disabled'> {
  const mode = mailMode();
  if (mode === 'disabled') return 'disabled';
  if (mode === 'console') {
    outbox.push({ ...m, at: new Date() });
    if (outbox.length > 50) outbox.shift();
    logger.info(
      { to: m.to, subject: m.subject },
      'SIMULATED email (MAIL_TRANSPORT=console): not sent',
    );
    return 'simulated';
  }
  await sendSmtp(m);
  return 'sent';
}
