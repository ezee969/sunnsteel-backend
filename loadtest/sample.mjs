// PLAT-04: what the backend and its database are doing while k6 runs.
//
// Every INTERVAL_MS it reads the API's own Prometheus endpoint (`/metrics`,
// allowlisted to localhost) and `pg_stat_activity`, and appends a CSV row:
// process CPU (cores used since the previous sample), resident memory, heap,
// event-loop lag, open handles, and the database's connections by
// application and state. On SIGTERM/SIGINT it also writes the heaviest
// statements from `pg_stat_statements`, which names a slow query.
//
//   DATABASE_URL  the app's database (local only)
//   METRICS_URL   default http://localhost:4000/api/metrics
//   OUT_DIR       default loadtest/results
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import pg from 'pg';

const DB = process.env.DATABASE_URL;
const METRICS = process.env.METRICS_URL ?? 'http://localhost:4000/api/metrics';
const OUT_DIR = process.env.OUT_DIR ?? 'loadtest/results';
const INTERVAL_MS = Number(process.env.INTERVAL_MS ?? 5000);
if (!DB) throw new Error('DATABASE_URL is required');
for (const url of [DB.replace(/^postgres(ql)?:/, 'http:'), METRICS]) {
  const host = new URL(url).hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error(`Refusing ${host}: local stack only`);
  }
}

mkdirSync(OUT_DIR, { recursive: true });
const csv = `${OUT_DIR}/resources.csv`;
const COLUMNS = [
  'time',
  'cpu_cores',
  'rss_mb',
  'heap_used_mb',
  'event_loop_lag_p99_ms',
  'active_handles',
  'open_streams',
  'db_prisma',
  'db_prisma_active',
  'db_jobs',
  'db_realtime',
  'db_total',
  'db_waiting_on_lock',
];
writeFileSync(csv, `${COLUMNS.join(',')}\n`);

const client = new pg.Client({ connectionString: DB, application_name: 'loadtest-sampler' });
await client.connect();

function metric(text, name) {
  const line = text.split('\n').find((l) => l.startsWith(`${name} `) || l.startsWith(`${name}{`));
  return line ? Number(line.trim().split(/\s+/).pop()) : NaN;
}

// Prisma's pool and the realtime listener both connect without a name; the
// listener is the one whose last statement was its LISTEN.
const PRISMA = `backend_type = 'client backend'
  AND application_name NOT IN ('sunnsteel-jobs', 'loadtest-sampler')
  AND query NOT ILIKE 'LISTEN%'`;

let lastCpu = null;
let lastAt = null;

async function sample() {
  const at = Date.now();
  let cpu = NaN, rss = NaN, heap = NaN, lag = NaN, handles = NaN, streams = NaN;
  try {
    const text = await (await fetch(METRICS)).text();
    const cpuSeconds = metric(text, 'process_cpu_seconds_total');
    if (lastCpu !== null) cpu = (cpuSeconds - lastCpu) / ((at - lastAt) / 1000);
    lastCpu = cpuSeconds;
    lastAt = at;
    rss = metric(text, 'process_resident_memory_bytes') / 1048576;
    heap = metric(text, 'nodejs_heap_size_used_bytes') / 1048576;
    lag = metric(text, 'nodejs_eventloop_lag_p99_seconds') * 1000;
    handles = metric(text, 'nodejs_active_handles_total');
    streams = metric(text, 'sunnsteel_realtime_open_streams');
  } catch {
    // The API not answering its metrics is itself the finding; the row says so.
  }
  const { rows } = await client.query(`
    SELECT
      count(*) FILTER (WHERE ${PRISMA}) AS prisma,
      count(*) FILTER (WHERE ${PRISMA} AND state = 'active') AS prisma_active,
      count(*) FILTER (WHERE application_name = 'sunnsteel-jobs') AS jobs,
      count(*) FILTER (WHERE query ILIKE 'LISTEN%') AS realtime,
      count(*) FILTER (WHERE backend_type = 'client backend') AS total,
      count(*) FILTER (WHERE wait_event_type = 'Lock') AS waiting
    FROM pg_stat_activity WHERE datname = current_database()`);
  const r = rows[0];
  const row = [
    new Date(at).toISOString(),
    cpu.toFixed(3),
    rss.toFixed(1),
    heap.toFixed(1),
    lag.toFixed(1),
    handles,
    streams,
    r.prisma,
    r.prisma_active,
    r.jobs,
    r.realtime,
    r.total,
    r.waiting,
  ];
  appendFileSync(csv, `${row.join(',')}\n`);
}

async function topStatements() {
  try {
    const { rows } = await client.query(`
      SELECT calls, round(total_exec_time::numeric, 1) AS total_ms,
             round(mean_exec_time::numeric, 2) AS mean_ms,
             round(max_exec_time::numeric, 1) AS max_ms,
             left(regexp_replace(query, '\\s+', ' ', 'g'), 300) AS query
      FROM pg_stat_statements
      WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
      ORDER BY total_exec_time DESC LIMIT 25`);
    writeFileSync(`${OUT_DIR}/top-statements.json`, JSON.stringify(rows, null, 2));
  } catch (error) {
    writeFileSync(`${OUT_DIR}/top-statements.json`, JSON.stringify({ error: String(error) }));
  }
}

const timer = setInterval(() => {
  sample().catch((e) => console.error('sample failed', e.message));
}, INTERVAL_MS);

async function stop() {
  clearInterval(timer);
  await topStatements();
  await client.end();
  process.exit(0);
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
console.log(`Sampling every ${INTERVAL_MS} ms into ${csv}`);
