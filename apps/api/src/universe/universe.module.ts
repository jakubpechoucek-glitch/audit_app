import { Module } from '@nestjs/common';
import { EntitiesService } from './entities.service';
import { EntityImportService } from './entity-import.service';
import { UniverseController } from './universe.controller';

@Module({
  controllers: [UniverseController],
  providers: [EntitiesService, EntityImportService],
  exports: [EntitiesService],
})
export class UniverseModule {}
