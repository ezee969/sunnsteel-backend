# Load testing (PLAT-04)

How the API behaves with many members at once: what was measured, the limits
found, what was fixed and what was not verified. The numbers come from the
**Load test** workflow ([.github/workflows/load-test.yml](../.github/workflows/load-test.yml));
each run's `results.md`, `resources.csv`, `top-statements.json`, `report.html`
and backend log are kept as a 30-day artifact.

## What runs

**Never against production.** It holds real members and real charges. The job
builds its own stack on a GitHub-hosted runner: a local Supabase (Auth and its
Postgres, Supabase CLI) for the members' identities, the app's database beside
it, and the commit's backend, built and started as production starts it
(`npm run start:prod`, `NODE_ENV=production`, `WORKOUT_ANALYTICS_JOBS=true`).
Nothing reaches Railway, Vercel, the production database or the owner's
Supabase project, and the repository is public, so the minutes and the
artifacts cost nothing.

- **Members** ([loadtest/seed-members.mjs](../loadtest/seed-members.mjs)):
  synthetic identities created through the local Supabase admin API with
  generated passwords (refused for any host but localhost). Each signs in,
  verifies with the API, sets its time zone (which starts its analytics
  projection), builds a one-day routine of four catalog exercises × 3 sets,
  follows the next five members and trains two workouts of history. The file
  holds the run's passwords and tokens, is gitignored and never uploaded.
- **Script** ([loadtest/k6/members.js](../loadtest/k6/members.js), k6), three
  roles, each its own k6 process:
  - `members`: one virtual user per member, never shared. A visit opens the
    dashboard (its ten reads, batched as the browser sends them), then trains
    (start, every set with 15-25 s rest, finish, recap; 60 %), reads the
    social pages (activity, notifications, search; 20 %) or the progress pages
    (20 %).
  - `streams`: realtime (SSE) streams held open, one per member (five, the
    server's cap, in the breakpoint run). The server ends a stream after
    14 minutes and the user opens the next.
  - `signin`: fresh sign-ins (Supabase's password grant, then the API's
    `verify`), about three an hour per member.

  A member's identity is its virtual user's id. k6 hands ids out across the
  scenarios of one process in no fixed order (measured: a members scenario
  beside a streams one got ids 6 and 10-16), hence one process per role.
- **Addresses**: every member sends its own `X-Real-IP`, as each real member
  arrives from its own address. The throttler keys on it (`clientIp`), and off
  Railway nothing overwrites it.
- **Machine**: a hosted runner has 4 vCPUs and 16 GB. The backend is pinned
  to CPUs 0-1; Postgres, Supabase, k6 and the sampler share 2-3. Production
  runs on Railway with an 8 vCPU / 8 GB limit (one replica, about 0.25 GB in
  use), with its database on its own service. These are this setup's numbers,
  to read beside Railway's metrics, not a promise about production.
- **Sampler** ([loadtest/sample.mjs](../loadtest/sample.mjs)): every 5 s, the
  backend's `/api/metrics` (CPU, memory, event-loop lag, open streams through
  the `sunnsteel_realtime_open_streams` gauge) and `pg_stat_activity`
  (connections by pool, active, waiting on a lock); `pg_stat_statements` at the
  end. [loadtest/report.mjs](../loadtest/report.mjs) turns a run into
  `results.md`, which is also the job summary.

### Profiles

| Profile | Members | Shape | When |
| --- | ---: | --- | --- |
| `smoke` | 20 | 30 s ramp, 2 min hold, short rests | daily at 06:30 UTC and by hand; thresholds fail the run |
| `target` | 100 | 2 min ramp, 10 min hold | by hand |
| `stress` | up to 400 | 100 → 200 → 300 → 400, 3 min each | by hand; its thresholds report and do not fail |
| `soak` | 100 | 45 min hold | by hand |
| `breakpoint` | 400 | no pauses, actions/s rising 20 → 600; stops itself once p95 > 1 s or errors > 5 % | by hand |

`gh workflow run load-test.yml -f profile=target` (optionally
`-f streams_per_member=5`, `-f connection_limit=10`). Locally,
`k6 run -e PROFILE=local loadtest/k6/members.js` checks the script against a
local API with a seeded `members.json`.

**Thresholds** (`members`): API errors < 1 %, API p95 < 500 ms and p99 <
1.5 s, the dashboard's reads p95 < 500 ms, a logged set p95 < 300 ms, a finish
p95 < 1.5 s, checks > 99 %. `streams`: no stream refused. `signin`: verify p95
< 500 ms, errors < 1 %. Progress answering 503 while a member's projection is
building is the documented state, not an error.

## Results

Run [46443239922](https://github.com/ezee969/sunnsteel-backend/actions/runs/46443239922)
(commit `c2b5ae8`), 2026-11-30.

| Profile | API p50 / p95 / p99 | Errors | Throughput | Backend CPU (avg / max of 2) | Memory (RSS max) | Streams held |
| --- | --- | ---: | --- | --- | ---: | ---: |
| smoke (20) | 15 / 44 / 75 ms | 0 % | 114 sets/min, 24 workouts | – | – | 20 |
| **target (100)** | **14 / 43 / 80 ms** | **0 %** | 234 sets/min, 200 workouts, 12 req/s | 0.13 / 0.26 | 502 MB | 100 |
| stress (to 400) | 17 / 51 / 95 ms | 0 % | 598 sets/min, 930 workouts, 30 req/s | 0.26 / 0.65 | 577 MB | 400 |
| soak (100, 45 min) | 12 / 33 / 60 ms | 0 % | 254 sets/min, 975 workouts | 0.11 / 0.28 | 490 MB | 100 |
| breakpoint | see below | 0 % | up to ~260 req/s | 1.01 / 1.91 | 752 MB | 2000 |

**At the target every threshold passes with a wide margin.** The slowest
route is the finish (p95 112 ms), then notifications (65 ms); a logged set is
18 ms at p95. At 400 members the p95 is still 51 ms. The database is never the
constraint: in every run at most one of Prisma's connections was busy at a
sampled instant, nothing waited on a lock, and the heaviest statement (the
dashboard's user read) averaged about 1 ms.

### Breaking point

With no pauses, at a rising rate and 2000 open streams, latency held until
about **250 API requests a second** and then collapsed within ten seconds:

| Time | API req/s | Dashboard p50 / p95 |
| ---: | ---: | --- |
| 120 s | 182 | 11 / 37 ms |
| 160 s | 250 | 21 / 102 ms |
| 180 s | 259 | 35 / 146 ms |
| 190 s | 268 | 471 / 2475 ms |

k6 stopped the run at 198 s. **The limit is CPU**: the backend's two pinned
cores were at 1.9, shared by the Node event loop and Prisma's query engine,
while the database stayed idle (statements under 1 ms on average, one
connection busy, no lock waits), memory stayed at 752 MB and no request
failed. That is about twenty times the target's 12 req/s. Production has more
cores, but one Node process uses one for JavaScript, so going far past this
means more replicas, not a bigger one; nothing in this run measured that.

### Soak

Run [46448677405](https://github.com/ezee969/sunnsteel-backend/actions/runs/46448677405)
(commit `d65bf35`): 100 members for 45 minutes, 975 workouts and 12,172 sets.
API p50 / p95 / p99 12 / 33 / 60 ms, no errors, every threshold passed. **No
leak shows**: the heap stayed between 80 and 100 MB after the start, resident
memory went from 281 to 309 MB and stopped rising for the last twenty
minutes, event-loop lag held at 11 ms, and the 100 streams were reopened
through three 14-minute lifetimes with none refused. Prisma held 17-18
connections throughout.

## Limits found

1. **Analytics backfill throughput -- fixed.** Each analytics tick ran a
   single batch (at most two workouts of one account) every five seconds, so a
   new account waited two ticks before progress answered, and every account
   waited behind the others: in the stress run, 75 of 810 accounts had their
   progress ready after 25 minutes, and progress answered 503 to the rest
   throughout. A tick now runs batches back to back until there is no work, a
   batch fails, or four seconds have passed
   ([analytics-drain.ts](../src/workouts/analytics/analytics-drain.ts)), each in
   its own transaction as before. Since then all 400 accounts were ready
   within three seconds of the last one signing up, at 400 concurrent members.
   A failing job still gets its three attempts a tick apart.
2. **CPU per instance -- recorded.** About 250 req/s on two cores, above.
3. **Connection resets on sign-in -- fixed.** In the breakpoint run 4 of 70
   `verify` calls failed with `connection reset by peer` -- two of them in
   the first minute, at low load -- and none in the other runs: the client
   reused a keep-alive connection Node was closing at its 5 s
   `keepAliveTimeout`. Behind Railway the client is its edge, which closes an
   idle HTTP/1.1 connection after 60 s (Railway's *Specs & Limits*), so Node
   now waits 65 s and `headersTimeout` 66 s
   ([http-timeouts.ts](../src/common/http-timeouts.ts)). Production had
   answered no 5xx in the week before (3,433 requests), so this is ahead of
   the traffic, not a fix for an outage.
4. **Six Prisma clients -- fixed.** Billing, moderation, routine drafts,
   training review and users each listed `DatabaseService` in their own
   `providers`, so Nest built a PrismaClient for each: six query engines and
   six pools. The 17-18 "Prisma" connections above were those pools, not one
   pool sized from the CPUs. The modules now import `DatabaseModule`, the one
   client's pool is `connection_limit=5` unless `DATABASE_URL` names another
   size ([connection-limit.ts](../src/database/connection-limit.ts)), and
   `scripts/connection-limits.test.ts` fails if a module provides its own
   client again. Idle, the local backend went from seven database connections
   to two.

### After the fixes

Runs [46506437987](https://github.com/ezee969/sunnsteel-backend/actions/runs/46506437987)
(target) and [46506443565](https://github.com/ezee969/sunnsteel-backend/actions/runs/46506443565)
(breakpoint), commit `ce41959`, 2026-11-30.

| | Before | After |
| --- | --- | --- |
| Target p50 / p95 / p99 | 14 / 43 / 80 ms | 12 / 31 / 63 ms |
| Target backend CPU (avg / max) | 0.13 / 0.26 | 0.10 / 0.21 |
| Prisma connections open (target, breakpoint) | 17-18, 17-18 | 5, 5 |
| Breakpoint: sign-ins reset | 4 of 70 | 0 of 65 |
| Breakpoint: stopped at | 198 s | 196 s |

The breaking point did not move: the rate rises the same way in every run
and k6 stopped within two seconds of where it did before, with the two cores
at 1.9. All five connections were busy only once the CPU was saturated, so
the pool is not what limits it. The lower target latency comes from one run
each, so read it as "no worse", not as a measured gain.

## Notes

- **Prisma's pool** is five connections (limit 4, above); `connection_limit`
  in `DATABASE_URL` overrides it, in production as here, and the workflow's
  `connection_limit` input tries a size.
- `GET /notifications` writes: it materializes what is due
  (`createMany ... skipDuplicates`), one cheap insert per read (0.27 ms mean).
- `/api/metrics` carries `sunnsteel_realtime_open_streams` (the streams open
  on that instance) besides the default process metrics.

## Not verified

- Production. Nothing here ran against Railway; its CPU, pool, edge and
  database latency (another service, over the private network) differ from
  this runner, where the database shares the machine.
- More than one replica, and the realtime fan-out across replicas.
- The frontend, Supabase Auth's own limits (its rate limits were raised for
  the run, since every member signs in from one address) and Vercel.
- Members on mobile networks: every request here crosses a loopback.
