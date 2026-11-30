import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { PrometheusMetricsService } from '../src/metrics/prometheus-metrics.service';
import type { RealtimeService } from '../src/realtime/realtime.service';

// PLAT-04: the load test learns how many streams are held from /metrics,
// since a client only sees a held stream once it ends.
test('metrics report the realtime streams open at scrape time', async () => {
  const realtime = { openStreams: 3 } as RealtimeService;
  const metrics = new PrometheusMetricsService(realtime);

  assert.match(await metrics.metricsText(), /^sunnsteel_realtime_open_streams 3$/m);

  (realtime as { openStreams: number }).openStreams = 0;
  assert.match(await metrics.metricsText(), /^sunnsteel_realtime_open_streams 0$/m);
});
