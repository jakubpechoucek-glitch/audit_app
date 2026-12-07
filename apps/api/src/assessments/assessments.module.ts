import { Module } from '@nestjs/common';
import {
  ApprovalsController,
  AssessmentsController,
  CalibrationController,
  CyclesController,
} from './assessments.controller';
import { AssessmentsService } from './assessments.service';
import { CalibrationService } from './calibration.service';
import { CyclesService } from '../cycles/cycles.service';

@Module({
  controllers: [CyclesController, AssessmentsController, CalibrationController, ApprovalsController],
  providers: [CyclesService, AssessmentsService, CalibrationService],
  exports: [CyclesService, AssessmentsService],
})
export class AssessmentsModule {}
