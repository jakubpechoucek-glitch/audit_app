import { Module, OnApplicationBootstrap, Inject } from '@nestjs/common';
import { AssessmentsModule } from '../assessments/assessments.module';
import { AiService } from '../ai/ai.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { OutboxDispatcher, QueueService } from '../queue/queue.service';
import { AdminController, MeController } from './admin.controller';
import { AdminService } from './admin.service';

@Module({
  imports: [AssessmentsModule],
  controllers: [AdminController, MeController],
  providers: [AdminService, IntegrationsService, DashboardService, AiService, QueueService, OutboxDispatcher],
  exports: [QueueService, OutboxDispatcher],
})
export class AdminModule implements OnApplicationBootstrap {
  constructor(
    @Inject(QueueService) private readonly queue: QueueService,
    @Inject(OutboxDispatcher) private readonly outbox: OutboxDispatcher,
  ) {}
  async onApplicationBootstrap() {
    // Channel adapter for notification events: mock delivery (Teams / Outlook stay disabled until approved).
    this.queue.register('notification.created', async () => undefined);
    await this.queue.start();
    this.outbox.start();
  }
}
