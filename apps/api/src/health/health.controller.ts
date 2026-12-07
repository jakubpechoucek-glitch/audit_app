import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../auth/auth.types';
import { DbService } from '../db/db.service';

@ApiTags('health')
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(@Inject(DbService) private readonly db: DbService) {}
  @Public() @Get('live') live() {
    return { status: 'ok' };
  }
  @Public()
  @Get('ready')
  async ready() {
    try {
      await this.db.ping();
      return { status: 'ready' };
    } catch {
      throw new ServiceUnavailableException({ code: 'NOT_READY', message: 'Database unavailable' });
    }
  }
}
