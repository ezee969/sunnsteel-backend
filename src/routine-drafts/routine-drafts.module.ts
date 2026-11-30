import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiUsageService } from '../ai/ai-usage';
import { BillingModule } from '../billing/billing.module';
import { DatabaseModule } from '../database/database.module';
import { ROUTINE_DRAFT_MODEL, routineDraftModelFrom } from './routine-draft-model';
import { RoutineDraftsController } from './routine-drafts.controller';
import { RoutineDraftsService } from './routine-drafts.service';

/** INTEL-03: natural-language routine drafts. */
@Module({
  imports: [DatabaseModule, BillingModule],
  providers: [
    AiUsageService,
    RoutineDraftsService,
    {
      provide: ROUTINE_DRAFT_MODEL,
      inject: [ConfigService],
      useFactory: routineDraftModelFrom,
    },
  ],
  controllers: [RoutineDraftsController],
})
export class RoutineDraftsModule {}
