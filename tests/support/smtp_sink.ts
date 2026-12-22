import net from 'node:net';

/**
 * Minimal in-process SMTP sink used by integration tests.
 *
 * It implements enough of SMTP/PLAIN/LOGIN for Nodemailer to send a real
 * message over TCP so tests exercise the production transport path rather than
 * mocking the mailer result.
 */
export class SmtpSink {
  private server: net.Server;
  private sockets = new Set<net.Socket>();
  readonly messages: string[] = [];
  private rejectNextRcpt = false;
  port = 0;

  constructor() {
    this.server = net.createServer((socket) => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
      let buffer = '';
      let inData = false;
      let dataLines: string[] = [];
      let authState: 'idle' | 'plain' | 'login-user' | 'login-pass' = 'idle';

      const write = (line: string) => {
        socket.write(`${line}\r\n`);
      };

      write('220 localhost ESMTP ragbase-test-sink');

      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        while (true) {
          const lineEnd = buffer.indexOf('\r\n');
          if (lineEnd === -1) {
            break;
          }
          const line = buffer.slice(0, lineEnd);
          buffer = buffer.slice(lineEnd + 2);

          if (inData) {
            if (line === '.') {
              inData = false;
              this.messages.push(dataLines.join('\r\n'));
              dataLines = [];
              write('250 2.0.0 queued');
            } else {
              dataLines.push(line.startsWith('..') ? line.slice(1) : line);
            }
            continue;
          }

          if (authState === 'plain') {
            authState = 'idle';
            write('235 2.7.0 authentication successful');
            continue;
          }
          if (authState === 'login-user') {
            authState = 'login-pass';
            write('334 UGFzc3dvcmQ6');
            continue;
          }
          if (authState === 'login-pass') {
            authState = 'idle';
            write('235 2.7.0 authentication successful');
            continue;
          }

          const upper = line.toUpperCase();
          if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
            write('250-localhost');
            write('250-AUTH PLAIN LOGIN');
            write('250 8BITMIME');
          } else if (upper.startsWith('AUTH PLAIN')) {
            if (line.trim().length > 'AUTH PLAIN'.length) {
              write('235 2.7.0 authentication successful');
            } else {
              authState = 'plain';
              write('334 ');
            }
          } else if (upper.startsWith('AUTH LOGIN')) {
            authState = 'login-user';
            write('334 VXNlcm5hbWU6');
          } else if (upper.startsWith('MAIL FROM:')) {
            write('250 2.1.0 sender ok');
          } else if (upper.startsWith('RCPT TO:')) {
            if (this.rejectNextRcpt) {
              this.rejectNextRcpt = false;
              write('550 5.1.1 mailbox unavailable');
            } else {
              write('250 2.1.5 recipient ok');
            }
          } else if (upper === 'DATA') {
            inData = true;
            write('354 end data with <CR><LF>.<CR><LF>');
          } else if (upper === 'RSET' || upper === 'NOOP') {
            write('250 2.0.0 ok');
          } else if (upper === 'QUIT') {
            write('221 2.0.0 bye');
            socket.end();
          } else {
            write('250 2.0.0 ok');
          }
        }
      });
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        const address = this.server.address();
        if (!address || typeof address === 'string') {
          reject(new Error('SMTP sink failed to bind'));
          return;
        }
        this.port = address.port;
        resolve();
      });
    });
  }

  failNextRcpt(): void {
    this.rejectNextRcpt = true;
  }

  clear(): void {
    this.messages.length = 0;
  }

  lastCode(): string {
    const last = this.messages[this.messages.length - 1];
    if (!last) {
      throw new Error('No SMTP message captured');
    }
    const headerEnd = last.indexOf('\r\n\r\n');
    const headers = headerEnd >= 0 ? last.slice(0, headerEnd) : '';
    const rawBody = headerEnd >= 0 ? last.slice(headerEnd + 4) : last;
    const encoding = headers.match(/Content-Transfer-Encoding:\s*(\S+)/i)?.[1]?.toLowerCase();
    let body = rawBody;
    if (encoding === 'base64') {
      body = Buffer.from(rawBody.replace(/\s+/g, ''), 'base64').toString('utf8');
    } else if (encoding === 'quoted-printable') {
      body = rawBody
        .replace(/=\r\n/g, '')
        .replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) =>
          String.fromCharCode(Number.parseInt(hex, 16)),
        );
    }
    const match = body.match(/(?<!\d)(\d{6})(?!\d)/);
    if (!match) {
      throw new Error('No six-digit verification code found in SMTP message');
    }
    return match[1] as string;
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) {
      socket.destroy();
    }
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}
