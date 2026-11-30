import { Injectable } from '@nestjs/common';
import { Gauge, Registry, collectDefaultMetrics } from 'prom-client';
import { RealtimeService } from '../realtime/realtime.service';

/**
 * PrometheusMetricsService
 * Exposes a registry with default Node.js process metrics, plus the realtime
 * streams this instance holds (PLAT-04: a load test reads it, since a client
 * only learns about a held stream once it ends).
 */
@Injectable()
export class PrometheusMetricsService {
  private readonly registry = new Registry();

  constructor(realtime: RealtimeService) {
    collectDefaultMetrics({ register: this.registry });
    new Gauge({
      name: 'sunnsteel_realtime_open_streams',
      help: 'Realtime (SSE) streams open on this instance',
      registers: [this.registry],
      collect() {
        this.set(realtime.openStreams);
      },
    });
  }

  async metricsText() {
    return await this.registry.metrics();
  }
}
