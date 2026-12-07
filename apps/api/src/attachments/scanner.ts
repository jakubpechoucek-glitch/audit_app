import net from 'node:net';
import type { Env } from '@audit/config';

export interface ScanResult {
  status: 'CLEAN' | 'QUARANTINED' | 'ERROR';
  scanner: string;
  signature?: string;
}
/** Malware-scan hook. Any failure of the scanner MUST NOT result in CLEAN. */
export interface Scanner {
  scan(body: Buffer): Promise<ScanResult>;
}

// Standard anti-virus test string (harmless by design); assembled so this file is not itself flagged.
const EICAR = Buffer.from(
  ['X5O!P%@AP[4\\PZX54(P^)7CC)7}$', 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'].join(''),
);

/** Development scanner: detects the EICAR test file only. NOT a substitute for a real engine in production. */
export class BuiltinScanner implements Scanner {
  async scan(body: Buffer): Promise<ScanResult> {
    return body.includes(EICAR)
      ? { status: 'QUARANTINED', scanner: 'builtin-eicar', signature: 'EICAR-Test-File' }
      : { status: 'CLEAN', scanner: 'builtin-eicar' };
  }
}

/** ClamAV `clamd` INSTREAM client. */
export class ClamAvScanner implements Scanner {
  constructor(
    private readonly host: string,
    private readonly port: number,
  ) {}
  scan(body: Buffer): Promise<ScanResult> {
    return new Promise((resolve) => {
      const sock = net.createConnection({ host: this.host, port: this.port });
      let out = '';
      const done = (r: ScanResult) => {
        sock.destroy();
        resolve(r);
      };
      sock.setTimeout(30_000, () => done({ status: 'ERROR', scanner: 'clamav', signature: 'timeout' }));
      sock.on('error', (e) => done({ status: 'ERROR', scanner: 'clamav', signature: e.message }));
      sock.on('data', (d) => (out += d.toString()));
      sock.on('end', () => {
        const m = out.match(/stream: (.+) FOUND/);
        if (m) return done({ status: 'QUARANTINED', scanner: 'clamav', signature: m[1] });
        done(
          /stream: OK/.test(out)
            ? { status: 'CLEAN', scanner: 'clamav' }
            : { status: 'ERROR', scanner: 'clamav', signature: out.trim().slice(0, 200) || 'empty response' },
        );
      });
      sock.on('connect', () => {
        sock.write('zINSTREAM\0');
        for (let i = 0; i < body.length; i += 64 * 1024) {
          const chunk = body.subarray(i, i + 64 * 1024);
          const len = Buffer.alloc(4);
          len.writeUInt32BE(chunk.length);
          sock.write(len);
          sock.write(chunk);
        }
        sock.write(Buffer.alloc(4));
      });
    });
  }
}

export const SCANNER = Symbol('SCANNER');
export const createScanner = (env: Env): Scanner =>
  env.SCANNER_DRIVER === 'clamav'
    ? new ClamAvScanner(env.CLAMAV_HOST, env.CLAMAV_PORT)
    : new BuiltinScanner();
