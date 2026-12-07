import { Module } from '@nestjs/common';
import type { Env } from '@audit/config';
import { ENV } from '../common/env';
import { AssessmentsModule } from '../assessments/assessments.module';
import { AttachmentsController } from './attachments.controller';
import { AttachmentsService } from './attachments.service';
import { createScanner, SCANNER } from './scanner';
import { createStorage, STORAGE } from './storage';

@Module({
  imports: [AssessmentsModule],
  controllers: [AttachmentsController],
  providers: [
    AttachmentsService,
    { provide: STORAGE, inject: [ENV], useFactory: (e: Env) => createStorage(e) },
    { provide: SCANNER, inject: [ENV], useFactory: (e: Env) => createScanner(e) },
  ],
  exports: [AttachmentsService],
})
export class AttachmentsModule {}
