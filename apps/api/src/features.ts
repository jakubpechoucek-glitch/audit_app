import { AssessmentsModule } from './assessments/assessments.module';
import { AdminModule } from './admin/admin.module';
import { AttachmentsModule } from './attachments/attachments.module';
import { PlansModule } from './plans/plans.module';
import { RiskConfigModule } from './config/config.module';
import { UniverseModule } from './universe/universe.module';

// Feature modules are appended here as the vertical slices are implemented.
export const FEATURE_MODULES: any[] = [
  UniverseModule,
  RiskConfigModule,
  AssessmentsModule,
  PlansModule,
  AttachmentsModule,
  AdminModule,
];
