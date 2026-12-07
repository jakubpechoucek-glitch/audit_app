import { Global, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AccessService } from '../access/access.service';
import { ApprovalService } from '../approvals/approval.service';
import { AuditService } from '../audit/audit.service';
import { AuthGuard, PermissionsGuard } from '../auth/auth.guard';
import { DbService } from '../db/db.service';
import { NotificationService } from '../notifications/notification.service';
import { WorkflowService } from '../workflow/workflow.service';
import { envProvider, getEnv } from './env';
import { AllExceptionsFilter } from './http';
import { IdempotencyInterceptor } from './idempotency';
import { SettingsService } from './settings.service';

const providers = [
  envProvider,
  DbService,
  AuditService,
  AccessService,
  SettingsService,
  NotificationService,
  WorkflowService,
  ApprovalService,
];

@Global()
@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: getEnv().RATE_LIMIT_PER_MINUTE }])],
  providers: [
    ...providers,
    // Order matters: rate-limit → authenticate (+CSRF) → authorize (permissions) → idempotency.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useExisting: AuthGuard },
    { provide: APP_GUARD, useExisting: PermissionsGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
  ],
  exports: providers,
})
export class CommonModule {}
