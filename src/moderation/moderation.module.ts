import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { ModerationController } from './moderation.controller';
import { ModerationService } from './moderation.service';
import { ModeratorGuard } from './moderator.guard';

/** TRUST-04: the review side of PROF-10, whose member-facing half is in `users`. */
@Module({
  imports: [DatabaseModule],
  providers: [ModerationService, ModeratorGuard],
  controllers: [ModerationController],
})
export class ModerationModule {}
