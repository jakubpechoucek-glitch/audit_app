import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AuditController } from './audit/audit.controller';
import { AuthModule } from './auth/auth.module';
import { CommonModule } from './common/common.module';
import { RequestContextMiddleware } from './common/http';
import { HealthController } from './health/health.controller';
import { FEATURE_MODULES } from './features';

@Module({
  imports: [CommonModule, AuthModule.forRoot(), ...FEATURE_MODULES],
  controllers: [HealthController, AuditController],
})
export class AppModule implements NestModule {
  configure(c: MiddlewareConsumer) {
    c.apply(RequestContextMiddleware).forRoutes('*');
  }
}
