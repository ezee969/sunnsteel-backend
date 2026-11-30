import { Module } from '@nestjs/common';
import { PrometheusMetricsService } from './prometheus-metrics.service';
import { MetricsController } from './metrics.controller';
import { RealtimeModule } from '../realtime/realtime.module';

/**
 * MetricsModule
 * Encapsulates metrics services and controllers
 */
@Module({
  imports: [RealtimeModule],
  providers: [PrometheusMetricsService],
  controllers: [MetricsController],
  exports: [PrometheusMetricsService],
})
export class MetricsModule {}
