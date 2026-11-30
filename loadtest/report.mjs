// PLAT-04: one Markdown page from a run -- k6's summary (latency per route,
// errors, throughput) and the sampler's resources -- for the job summary and
// the results document.
//
//   node loadtest/report.mjs <results dir> [title]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const dir = process.argv[2] ?? 'loadtest/results';
const title = process.argv[3] ?? 'Load test';
const summary = JSON.parse(readFileSync(`${dir}/summary.json`, 'utf8'));
const m = summary.metrics;

const ms = (v) => (v === undefined || Number.isNaN(v) ? '–' : `${Math.round(v)}`);
const lines = [`## ${title}`, ''];

const dur = m['http_req_duration{kind:api}']?.values ?? m.http_req_duration?.values;
const failed = m['http_req_failed{kind:api}']?.values?.rate ?? m.http_req_failed?.values?.rate;
const reqs = m.http_reqs?.values;
const runSeconds = summary.state?.testRunDurationMs ? summary.state.testRunDurationMs / 1000 : NaN;
lines.push(
  '| | |',
  '| --- | --- |',
  `| Run | ${Math.round(runSeconds)} s, peak ${m.vus_max?.values?.max ?? '–'} users |`,
  `| API latency p50 / p95 / p99 | ${ms(dur?.med)} / ${ms(dur?.['p(95)'])} / ${ms(dur?.['p(99)'])} ms |`,
  `| API errors | ${failed === undefined ? '–' : (failed * 100).toFixed(2)} % |`,
  `| Requests | ${reqs?.count ?? '–'} (${reqs?.rate?.toFixed(1) ?? '–'}/s, all kinds) |`,
  `| Sets logged | ${m.sets_logged?.values?.count ?? 0} (${((m.sets_logged?.values?.rate ?? 0) * 60).toFixed(0)}/min) |`,
  `| Workouts finished | ${m.workouts_finished?.values?.count ?? 0} |`,
  `| Streams opened / refused | ${m.streams_opened?.values?.count ?? 0} / ${m.streams_refused?.values?.count ?? 0} |`,
  `| Checks passed | ${((m.checks?.values?.rate ?? 0) * 100).toFixed(2)} % |`,
  '',
);

// Per route: k6 keeps a sub-metric only for a tag named in a threshold, so
// the per-name table comes from handleSummary's extra metrics when present.
const perName = Object.entries(m)
  .filter(([k]) => /^http_req_duration\{.*name:/.test(k))
  .map(([k, v]) => [k.replace(/^http_req_duration\{|\}$/g, ''), v.values]);
if (perName.length) {
  lines.push('| Route | p50 | p95 | p99 | max | count |', '| --- | ---: | ---: | ---: | ---: | ---: |');
  for (const [k, v] of perName.sort((a, b) => (b[1]['p(95)'] ?? 0) - (a[1]['p(95)'] ?? 0))) {
    lines.push(`| ${k} | ${ms(v.med)} | ${ms(v['p(95)'])} | ${ms(v['p(99)'])} | ${ms(v.max)} | ${v.count ?? '–'} |`);
  }
  lines.push('');
}

const thresholds = Object.entries(m).flatMap(([k, v]) =>
  Object.entries(v.thresholds ?? {}).map(([t, r]) => `| \`${k}\` | \`${t}\` | ${r.ok ? 'pass' : '**fail**'} |`),
);
if (thresholds.length) {
  lines.push('| Metric | Threshold | Result |', '| --- | --- | --- |', ...thresholds, '');
}

if (existsSync(`${dir}/resources.csv`)) {
  const [head, ...rows] = readFileSync(`${dir}/resources.csv`, 'utf8').trim().split('\n');
  const cols = head.split(',');
  const data = rows.map((r) => r.split(','));
  const col = (name) => data.map((r) => Number(r[cols.indexOf(name)])).filter((v) => !Number.isNaN(v));
  const max = (name) => Math.max(...col(name));
  const avg = (name) => {
    const v = col(name);
    return v.reduce((a, b) => a + b, 0) / (v.length || 1);
  };
  lines.push(
    '| Resource (backend process, its database) | avg | max |',
    '| --- | ---: | ---: |',
    `| CPU (cores) | ${avg('cpu_cores').toFixed(2)} | ${max('cpu_cores').toFixed(2)} |`,
    `| Resident memory (MB) | ${avg('rss_mb').toFixed(0)} | ${max('rss_mb').toFixed(0)} |`,
    `| Heap used (MB) | ${avg('heap_used_mb').toFixed(0)} | ${max('heap_used_mb').toFixed(0)} |`,
    `| Event-loop lag p99 (ms) | ${avg('event_loop_lag_p99_ms').toFixed(0)} | ${max('event_loop_lag_p99_ms').toFixed(0)} |`,
    `| Open realtime streams | ${avg('open_streams').toFixed(0)} | ${max('open_streams')} |`,
    `| Prisma connections (active) | ${avg('db_prisma_active').toFixed(1)} | ${max('db_prisma_active')} |`,
    `| Prisma connections (open) | ${avg('db_prisma').toFixed(1)} | ${max('db_prisma')} |`,
    `| pg-boss connections | ${avg('db_jobs').toFixed(1)} | ${max('db_jobs')} |`,
    `| Waiting on a lock | ${avg('db_waiting_on_lock').toFixed(2)} | ${max('db_waiting_on_lock')} |`,
    `| First / last RSS (MB) | ${col('rss_mb')[0]?.toFixed(0)} | ${col('rss_mb').at(-1)?.toFixed(0)} |`,
    '',
  );
}

if (existsSync(`${dir}/top-statements.json`)) {
  const top = JSON.parse(readFileSync(`${dir}/top-statements.json`, 'utf8'));
  if (Array.isArray(top) && top.length) {
    lines.push('| Statement (by total time) | calls | mean ms | max ms |', '| --- | ---: | ---: | ---: |');
    for (const s of top.slice(0, 10)) {
      lines.push(`| \`${s.query.slice(0, 120).replace(/\|/g, '\\|')}\` | ${s.calls} | ${s.mean_ms} | ${s.max_ms} |`);
    }
    lines.push('');
  }
}

const out = lines.join('\n');
writeFileSync(`${dir}/results.md`, out);
console.log(out);
