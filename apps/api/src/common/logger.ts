import { LoggerService } from '@nestjs/common';
import { currentContext } from './context';

const LEVELS = ['debug', 'info', 'warn', 'error'] as const;
type Level = (typeof LEVELS)[number];

/** Structured JSON logger (one line per event, correlation id attached). Secrets must never be passed in. */
export class JsonLogger implements LoggerService {
  constructor(private readonly min: Level = 'info') {}
  private write(level: Level, message: unknown, ctx?: string, extra?: Record<string, unknown>) {
    if (LEVELS.indexOf(level) < LEVELS.indexOf(this.min)) return;
    const c = currentContext();
    const line = {
      ts: new Date().toISOString(),
      level,
      ctx,
      msg: typeof message === 'string' ? message : JSON.stringify(message),
      correlationId: c.correlationId,
      actor: c.actorUserId,
      ...extra,
    };
    (level === 'error' ? process.stderr : process.stdout).write(JSON.stringify(line) + '\n');
  }
  log(m: unknown, ctx?: string) {
    this.write('info', m, ctx);
  }
  error(m: unknown, trace?: string, ctx?: string) {
    this.write('error', m, ctx, trace ? { trace } : undefined);
  }
  warn(m: unknown, ctx?: string) {
    this.write('warn', m, ctx);
  }
  debug(m: unknown, ctx?: string) {
    this.write('debug', m, ctx);
  }
  verbose(m: unknown, ctx?: string) {
    this.write('debug', m, ctx);
  }
}
