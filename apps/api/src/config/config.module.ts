import { Global, Module } from '@nestjs/common';
import { CategoriesService } from './categories.service';
import { ConfigController } from './config.controller';
import { RuleSetService } from './rule-set.service';

@Global()
@Module({
  controllers: [ConfigController],
  providers: [CategoriesService, RuleSetService],
  exports: [CategoriesService, RuleSetService],
})
export class RiskConfigModule {}
