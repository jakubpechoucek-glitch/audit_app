import { DynamicModule, Module } from '@nestjs/common';
import { getEnv } from '../common/env';
import { AuthController, DevAuthController } from './auth.controller';
import { OidcService } from './oidc';
import { SessionService } from './session.service';
import { AuthGuard, PermissionsGuard } from './auth.guard';

@Module({})
export class AuthModule {
  static forRoot(): DynamicModule {
    const dev = getEnv().AUTH_MODE === 'dev';
    return {
      module: AuthModule,
      global: true,
      controllers: dev ? [AuthController, DevAuthController] : [AuthController],
      providers: [SessionService, OidcService, AuthGuard, PermissionsGuard],
      exports: [SessionService, AuthGuard, PermissionsGuard],
    };
  }
}
