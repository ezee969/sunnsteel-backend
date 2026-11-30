# AGENTS.md

This file provides guidance to coding agents (Codex and others) when working with code in this repository.

**Read [`../AGENTS.md`](../AGENTS.md) first**: it holds what is common to the three Sunnsteel repositories -- how they connect, running everything locally, local test data, publishing contracts, shipping and the roadmap. This file holds only what is true of this repository.

## Project

NestJS + Prisma backend for Sunnsteel (workout/routine tracking). Runs on Windows 11. Start, restart and stop the dev server yourself when you need it, and say so when you do — there is no need to ask the owner first. Stop it before `npm run verify` and before any Prisma migration or `generate`, which need the query-engine DLL free.

## Commands

- Run API: `npm run start:dev` (`node --watch` over ts-node, default `http://localhost:4000/api`)
- Run API + frontend together: `npm run dev:all` (PowerShell launcher `scripts/start-dev.ps1`; `npm run dev:all:cmd` for `scripts/start-dev.bat`), each server in its own window; the launchers resolve both repositories relative to themselves
- Build: `npm run build` (`tsc -p tsconfig.build.json`)
- Lint: `npm run lint` / `npm run lint:fix`
- Typecheck: `npm run typecheck`
- Format: `npm run format`
- Full gate (run before considering work done): `npm run verify` (lint && typecheck && test && build && test:build)
- Prisma migrate: `npx prisma migrate dev`
- Seed DB / load exercises: `npm run db:seed` (alias `npm run db:add-exercises`) — both run `prisma/add-exercises.ts`, the idempotent exercise-catalog loader. This is also the `prisma migrate reset`/`migrate dev` seed hook.

`npm test` runs the Node test runner via the existing ts-node dependency over every `scripts/*.test.ts` listed in `package.json` (the integration tests run separately, `npm run test:analytics:integration`); it is included in `npm run verify`, whose output carries the current tally. A new test file must be added to the `test` script or it never runs.

## Database

**Local development** is a PostgreSQL 17 server owned by this machine, not a hosted provider: `localhost:5432`, database `sunnsteel`, user `postgres`. Since the machine was reinstalled (2026-11-27) it is the EDB build installed with `winget install PostgreSQL.PostgreSQL.17`: binaries in `C:\Program Files\PostgreSQL\17\bin`, data in `C:\Program Files\PostgreSQL\17\data`, and **a Windows service, `postgresql-x64-17`, that starts with Windows**. `sc.exe query postgresql-x64-17` shows its state and `sc.exe start postgresql-x64-17` starts it (from an elevated shell); the logs in `data\log` are the first thing to read when a connection fails. `.env` holds the only copy of its generated password. A fresh database is `npx prisma migrate deploy` then `npm run db:seed`.

**The `tsx` scripts read `.env` themselves** (`--env-file-if-exists=.env` on every `db:*`, `jobs:replay` and `evals:*` script, Node 22): a variable already set in the environment wins, and without the file -- CI, Railway -- nothing is read and nothing fails. Before that, `npm run db:seed` worked only with `DATABASE_URL` exported in the shell; the Prisma CLI loads `.env` on its own and never needed it.

**Local accounts are test data** (the workspace [`CLAUDE.md`](../CLAUDE.md) has the rule and the test account). Here: `e2e-sweep@sunnsteel.test` is a moderator through `db:seed:moderator` (the sweep's /moderation cases need it), and `npm run api:as-test -- GET users/profile` ([scripts/as-test-user.ts](scripts/as-test-user.ts)) calls a guarded local route as it -- signing in with the credentials in the frontend's gitignored `.env.e2e.local`, never printing them or the token, and refusing any host but localhost. The portfolio seed (`npm run db:seed:portfolio`) defaults to that account.

**Production** is Railway Postgres 17 in the `SUNS sv` project, reached over Railway's private network; the backend service composes its `DATABASE_URL` from `${{Postgres.POSTGRES_PASSWORD}}` and `${{Postgres.RAILWAY_PRIVATE_DOMAIN}}`. **There is no public TCP proxy**, so the database is unreachable from a developer machine by design. Working with production data means taking a dump through Railway, never repointing `.env` at it.

The **backend service itself is public** at `https://sunnsteel-backend-production.up.railway.app` (port 4000, healthcheck `/api/health`), and the Railway API is reachable through the authenticated Railway MCP connector — deploy status, service config and logs are readable without touching the database. Read those rather than guessing at production state.

**A red CI run does not fail the deploy — it silently skips it.** The service
has `checkSuites: true`, so Railway waits for the GitHub check suite and marks
the deployment `SKIPPED` when it is red. Production then stays on the previous
commit with nothing that looks like a failure. After any push, confirm the
deployment reached `SUCCESS`; a green `git push` proves nothing. This is a good
property — it is what kept a four-day-stale production from taking a broken
migration — but only if somebody checks.

**The frontend's end-to-end path runs against each new `main` here (PLAT-03).** [.github/workflows/notify-e2e.yml](.github/workflows/notify-e2e.yml) sends the frontend repository a `repository_dispatch` (`backend-main`, with the commit) on every push to `main`, so a backend change that breaks sign-in, routines or training fails there without waiting for a frontend change. It needs an `E2E_DISPATCH_TOKEN` secret (a fine-grained token on `ezee969/sunnsteel-frontend` with Contents: read and write) and skips without one, and **it never fails**: a red check here makes Railway skip the deploy (above), so a dispatch that did not go through only warns. The frontend's daily run covers the backend either way.

**Migrations run before the deploy goes live, not at boot.** `railway.json` sets `preDeployCommand` to `npx prisma migrate deploy`; a migration that fails there aborts the deploy and the running version keeps serving. `startCommand` is `npm run start:prod`, which does **not** migrate. Confirmed working on 2026-09-21: the deploy logged `migrate deploy` at 11:57:16 from the hook and the service started at 11:57:28. **Never move migrations back into the start command**: a failure there is an outage rather than a failed deploy, because `restartPolicyType: ON_FAILURE` retries the boot ten times with the service down. `npm run deploy` still exists for running both by hand.

Until 2026-09-20 both ran against a single hosted Neon database; that project is deleted, and a reference to Neon anywhere is stale. The split has a consequence worth holding on to: **local data no longer mirrors production**, and `prisma migrate reset` or a destructive script is now safe to run locally, which it was not while `.env` pointed at the deployment database. Local started from a dump of that shared database taken on 2026-09-20; it was kept under the previous machine's user profile, and where it is since the 2026-11-27 reinstall is not recorded.

## Architecture

### Module layout

Feature modules under `src/` (achievements, activity, ai, auth, billing, common, consumer-requests, database, exercises, goals, health, i18n, jobs, messages, metrics, moderation, notifications, observability, realtime, routine-drafts, routines, schedule, search, training-review, users, workouts). `DatabaseService extends PrismaClient` (`src/database/database.service.ts`) is exported via `DatabaseModule` and injected everywhere Prisma access is needed. Controllers share the `RequestWithUser` type from `src/common/types/request-with-user.ts` rather than redeclaring it.

### Auth (Supabase)

- Supabase Auth issues JWTs; `SupabaseJwtStrategy`/`SupabaseJwtGuard` (`src/auth/strategies`, `src/auth/guards`) validate bearer tokens and sync the user into the local DB.
- Protect endpoints with `@UseGuards(SupabaseJwtGuard)`.
- **Tokens are verified locally, never with a call to Supabase Auth (TD-43).**
  `SupabaseService.verifyToken` runs `supabase.auth.getClaims`, which checks the
  ES256 signature against the project's JWKS (fetched once per process, kept
  ten minutes, refetched for an unknown key id) and `exp`, then
  `identityFromClaims` ([src/auth/access-token-claims.ts](src/auth/access-token-claims.ts))
  requires the project's issuer, the `authenticated` audience and role, and a
  subject -- `getClaims` checks none of those. Never decode a token without
  `getClaims` first. Identity, email and name come from the claims; the local
  lookup by `supabaseUserId` stays uncached (1.8 ms p50, measured). The
  trade-off is revocation: a token stays accepted until `exp` after its
  session ends, and an email change reaches the local row on the next token
  refresh. Restoring `getUser` in the guard puts ~260 ms and a Supabase Auth
  dependency back on every request; `scripts/supabase-auth.test.ts` asserts
  there is no `/auth/v1/user` call for an existing account. **The one remote
  call is on a lookup miss (TRUST-01):** before linking or creating an account,
  `getOrCreateUser` asks `getUser` whether the sign-in still exists and is the
  one the claims name. A first sign-in pays it once; without it a deleted
  member's unexpired token would recreate an empty account.
- `POST /auth/supabase/verify` (`src/auth/supabase-auth.controller.ts`) verifies a token and creates the account on first sight. **It sets no cookie.** The
  `ss_session=1` marker the frontend middleware reads is the frontend's own,
  set same-origin by its `/api/session` route: a cookie in this service's
  response is scoped to this service's domain, which is a third party to the
  app, so it was never sent back and middleware never saw it. This file said
  the opposite until 2026-09-22. Do not add one here again.
- **Supabase is the whole of authentication.** TD-47 retired what sat beside
  it: `TokenModule`/`TokenService` and `@nestjs/jwt` (no callers, plus a cron
  clearing a table with no writer), `POST /auth/supabase/migrate` (unguarded,
  took email and password and returned the account id on a match — a
  credential-testing oracle), `GET /auth/supabase/profile`, `POST
  /auth/supabase/logout`, `UsersService.create`, `findByEmailWithPassword`,
  `bcrypt`, and the `RefreshToken`/`BlacklistedToken` tables with
  `User.password` (migration `20260922140000_drop_legacy_auth`; production had
  0 accounts with a password when it ran). There is no password path left —
  do not reintroduce one without a product decision.

### Workouts module — service decomposition

`workouts.service.ts` is a thin facade over single-purpose services. The session lifecycle lives under `src/workouts/services/`, barrel-exported via `services/index.ts`:

- `workout-session-start.service.ts` — starting or resuming a session; reuse refreshes `lastActivityAt`
- `workout-session-log.service.ts` — logging sets during a session
- `workout-session-finish.service.ts` — finishing a session (applies weight progression)
- `workout-session-recap.service.ts` — the reconstructible recap of one finished session
- `workout-session-substitution.service.ts` — LIVE-11 in-session exercise swaps, refused once the slot has a completed set
- `workout-session-correction.service.ts` — LIVE-17 corrections of the latest finished workout, re-deriving everything it fed
- `workout-session-day-edit.service.ts` — LIVE-25 changes to the day being trained from the live workout: an exercise added for good (a new `RoutineExercise` row at the end of the session's own `routineDayId`, so a block's or deload's working copy while one is in force) a reorder (`order` and `linkedToNext` updated in place, a link kept only while its pair stays side by side -- or, LIVE-29, the `linkedToNext` the request gives at each place, normalized and refused with `EXERCISE_GROUP_TOO_LARGE` past the group limit) and, LIVE-27, a prescribed set removed (`plannedSetRemoval`: never a done set, the last set, an 8-week block's working set or a match set's only working set; the sets after it, their rows and today's logs renumbered lowest first). Both write in place -- never the recreate a routine edit does, which `ROUTINE_ACTIVE_SESSION` refuses while a workout is live -- and rewrite the snapshot's `routineDay.exercises` in the same transaction (an added slot carries `addedAt`), so the set-log checks, the finish, the recap and corrections read the day as it now stands. LIVE-28 removes an exercise the same way (`plannedExerciseRemoval`, contracts' `removeExerciseLinks`): every set log of the slot goes, done ones included -- by the owner's decision its work no longer counts, since the exercise is gone either way -- with its swap and its note; the `RoutineExercise` row of the plan being trained is deleted with its sets and, on an 8-week block, the block's state that lives on it; the rest close up in order with a group's links bridged as the builder bridges them; and the day's one exercise is refused (409 `DAY_EDIT_LAST_EXERCISE`: it can only be swapped)

The reads, the Progress endpoints and session sharing are top-level files in `src/workouts/`, imported directly rather than through the barrel:

- `workout-session-read.service.ts` — reads/listing
- `workout-progress.service.ts` — the dashboard progress summary, read from the active timezone-matched analytics projection (`503` until it is ready)
- `workout-strength-trend.service.ts` — bounded best-set/e1RM record-frontier series from indexed `PERSONAL_RECORD` events
- `workout-exercise-performance.service.ts` — paginated terminal-session history with completed sets, snapshot context, notes and progression events
- `workout-muscle-heatmap.service.ts` — bounded 4–12-week muscle distribution from the active timezone-matched analytics projection, in the member's weeks (PREF-04)
- `workout-volume-trend.service.ts` — bounded weekly volume and completed-set comparisons across the total, muscles, historical routines and exercises, in the member's weeks (PREF-04)
- `workout-session-comparison.service.ts` — the latest two completed snapshots of one stable routine-day identity
- `workout-progress-timeline.service.ts` — cursor-paginated `PERSONAL_RECORD`/`PROGRESSION_CHANGED` feed; the optional `exerciseId` (EXER-01) filters on the top-level payload id both event families carry, so it walks the same owner-scoped index, and a cursor from another exercise's feed is rejected. A record's `previous` is the **best** earlier record of its exercise (on a clean chain, the one just before it), and a record that does not beat it is left out of the page rather than failing it (TD-58); the cursor compares the UTC wall clock cast to `timestamp`, as NAV-01's search cursor does, because a `Date` parameter is shifted by a non-UTC session zone and repeated rows
- `workout-personal-goals.service.ts` — PROG-08 private measurable goals evaluated from bounded rollups, the streak projection and persisted records
- `workout-goal-suggestions.service.ts` — ACH-06 goal suggestions and their dismissals (see [docs/domain-rules.md](docs/domain-rules.md))
- `workout-plateaus.service.ts` — PROG-09 plateau watch: one query over the owner's `PersonalRecord` rows and the completed loaded sets of terminal sessions in an 8-week window, evaluated by the pure `evaluatePlateaus` against the `PLATEAU_*` contract thresholds and the account's `User.plateauMinSessions` (PREF-05: default 4, a 3–8 check constraint in migration `20260914210000_plateau_min_sessions`, also applied by `scripts/prepare-analytics-test-db.ts`, and saved through `PUT /users/preferences/plateaus` in `src/users/plateau-preferences.service.ts`); a lift whose estimated 1RM rose is never flagged
- `workout-training-signals.service.ts` — PROG-10 training signals: one query over the completed sets of the owner's finished and ended-early workouts that ended in the last two `TRAINING_SIGNAL_PERIOD_DAYS` periods (28 days), plus those workouts' snapshots for their rep targets, evaluated by the pure `evaluateTrainingSignals`: average RPE on the lifts rated in both periods, sets short of their snapshot floor (a fixed target's reps, a range's minimum), lifts whose best estimated 1RM fell in each of their last two sessions, and workouts with a completed set. Deload sessions count only as workouts, a workout with no completed set is not counted, the `TRAINING_SIGNAL_*` thresholds travel with every response, and nothing names a cause
- `workout-deload-suggestion.service.ts` — INTEL-02 deload suggestion: reads the PROG-10 inputs once over 35 days and runs the same `evaluateTrainingSignals` for today and for `DELOAD_SUGGESTION_EARLIER_DAYS` (7) ago; a load signal (effort, rep targets or declines, never workouts) marked in both, or two marked today, is sustained. It then refuses while any deload is in force or planned or one ended within `DELOAD_SUGGESTION_COOLDOWN_DAYS` (21), picks the active routine with the most workouts in the last 14 days, starts today (tomorrow when that routine was trained today) for the ROUT-16 default 7 days cut at a block boundary, and requires something planned in that window (`routinesPlannedOn`, or a rotation without training weekdays). It returns the ROUT-16 default loads and sets and creates nothing: the member saves the deload in the existing dialog. Every refusal is a stated `unavailable` reason
- `workout-block-comparison.service.ts` — PROG-11 training-block comparison, served by `TrainingBlockComparisonController` at `GET /routines/:id/training-blocks/:seriesId/comparison` beside the routine's own block routes: a started block (up to today while it runs) beside the block before it on the same routine, or the same number of days before it for the first block, a running block cutting the earlier period to the days elapsed and each capped at `TRAINING_BLOCK_COMPARISON_MAX_DAYS` (365). It reads that routine's completed sets through the PROG-10 `readInputs` (with its `routineId` filter), places each by its owner-local end date and reuses PROG-10's `effortSignal` and `repTargetSignal` across the two periods; planned workouts come from `routinesPlannedOn` up to today (null for a rotation without training weekdays), deload workouts count as workouts but stay out of effort, rep targets and lifts, and lifts trained in both are listed alphabetically by best estimated 1RM. Nothing is ranked; another member's routine answers 404 and a block not yet started 400
- `workout-session-share.service.ts` — SOC-07 revocable, field-scoped session share links

Active workout sessions are recoverable user data. Do not restore a timer that
silently marks stale sessions `ABORTED`: LIVE-10 deliberately leaves them active
until the owner resumes, completes the saved work, or discards it. Staleness is
derived by the frontend from the existing `lastActivityAt`/`startedAt` fields;
resuming through `POST /workouts/sessions/start` refreshes `lastActivityAt`.

When adding workout behavior, add a new focused service (or extend the matching one above) rather than growing `workouts.service.ts` or `WorkoutsController` directly.

### Progression schemes

Progression is tracked **per exercise** (`RoutineExercise.progressionScheme`), never per routine. The backend accepts four live schemes, enforced by `LIVE_PROGRESSION_SCHEMES` in `src/routines/dto/create-routine.dto.ts`:

- `NONE` — no automatic progression
- `DOUBLE_PROGRESSION` — increase reps first, then weight once all sets hit target
- `DYNAMIC_DOUBLE_PROGRESSION` — each set progresses independently
- `LINEAR_PERIODIZATION` — an 8-step block by percentage of a fixed reference max and a target RIR per set (ROUT-17 to ROUT-19, below)

Progression is applied on session finish in `workout-session-finish.service.ts`. **Only a completed set carries its logged weight into the routine (TD-49):** `carryLoggedWeight` in [progression-changes.ts](src/workouts/progression-changes.ts) requires `isCompleted`, the same condition `hitTarget` uses, so a weight typed or filled into a set that was then skipped never becomes the next workout's prescription. A LIVE-17 correction re-derives through the same rule, so ticking a set there carries its weight and unticking one restores the prescription.

**A match set (LIVE-26, `SetKind.MATCH`) is myo-rep match**: it lifts its target set's load -- the last working set before it (contracts' `matchTargetSetNumber`) -- against that set's logged reps, so a routine stores it with no load and no reps ([routine-set-data.ts](src/routines/routine-set-data.ts)) and refuses one that does not follow a working set, more than `MATCH_SETS_MAX` in a row, or any on an 8-week block ([match-sets.ts](src/routines/match-sets.ts), migration `20261123120000_myo_rep_match`). On a set log `reps` stays the first effort and `matchReps Int[]` holds the mini-sets, kept only on a match set (`matchRepsWrite`). It counts as one set and as work, is required to finish and never progresses (`countsForProgression`); **volume reads `repsDone`** (the first effort plus its mini-sets) in the day rollups, the recap, the volume trend, block comparison and the training review, while records, the estimated 1RM, plateaus and the signals read `reps` alone, so a reader that misses `repsDone` undercounts volume rather than inventing a record. Corrections take `matchReps` on a match set and leave them as they were when omitted.

⚠️ Reps-to-Failure (RtF / `PROGRAMMED_RTF`) was removed from the backend and shared contracts. The Prisma enum may still carry `PROGRAMMED_RTF`/`PROGRAMMED_RTF_HYPERTROPHY` values until the DB migration lands — do not wire them back up. The DTO restricts accepted schemes to the four above regardless of the database enum.

**An 8-week block moves by its step, never by the logged sets (ROUT-17 to ROUT-19).** A `LINEAR_PERIODIZATION` exercise keeps contracts' `LinearPeriodizationState` -- its reference max (kg), phase (`BLOCK`, `FINISHED`, `RECOVERY`), step 1-8, block number and the step 7-8 sets kept for the estimate -- as JSON in `RoutineExercise.linearPeriodization` (migration `20261005120000_linear_periodization`, idempotent, registered in `scripts/prepare-analytics-test-db.ts`, which also adds the enum values and `WorkoutSession.linearBlockChanges`). Every edit recreates exercise rows, so the state **travels in the request and in every setup like the set loads do** (`captureRoutineSetup`, `setupToRoutineUpdate`, `workingCopyDays`); [linear-periodization.ts](src/routines/linear-periodization.ts) reads it tolerantly (`readLinearState`), refuses a bad one (`LINEAR_BLOCK_INVALID`) and **regenerates the working sets from it on every write** (`lpStoredSets`: three at the step's load -- reference × percentage on the exercise's increment, a tie rounding down -- with no rep target and the target's lower RIR, the final step's three while `FINISHED`, the recovery step's 2 × 5 at 70 % in `RECOVERY`), keeping the warm-ups first; FIXED sets of such an exercise may therefore have null reps. Because the loads are materialized, deloads (`applyDeload`), warm-ups that follow the load and every reader of a routine's sets work unchanged. **A share or clone drops the owner's block** (`withoutOwnersBlocks`: no state, no loads), and a clone's LP exercise waits for its own reference max. The snapshot freezes the slot's state: during a workout [session-linear-block.ts](src/workouts/session-linear-block.ts) makes a set log store the snapshot's prescribed load whatever weight is sent, and refuses an extra set (`LINEAR_BLOCK_EXTRA_SET`) or a change of a working set's kind (`LINEAR_BLOCK_KIND_FIXED`); a slot swapped for today is free, and applying a swap to the routine is refused while the slot has a reference max (`LINEAR_BLOCK_SWAP_ROUTINE`). **At finish** [linear-block-advance.ts](src/workouts/linear-block-advance.ts) advances each LP slot whose working sets were all ticked with reps (contracts' `advanceLinearPeriodization`; a deload, an ended-early workout or a swap moves nothing, and `buildProgressionOutcome` skips LP exercises), **only while the routine row still stands where the workout started** (`sameLpPosition`), so a restart, an edit or a choice made since is never overwritten; it stores each move with its before and after state on `WorkoutSession.linearBlockChanges`, which the finish response and the recap return. Step 8 finishes the block with an estimate (`lpEstimate`: Epley on reps plus the target RIR's midpoint over steps 7-8, reps + RIR at most 10, the median of at least three, rounded down) and writes a `LINEAR_BLOCK_FINISHED` notification directly (`sourceKey` `linear-block:<session>:<slot>`; the `Notification` insert trigger announces it). No push: the block finishes while its member is looking at the recap. **What follows is the member's choice**, `PUT /routines/:id/exercises/:routineExerciseId/linear-block` ([linear-blocks.service.ts](src/routines/linear-blocks.service.ts), any exercise of the routine including a block's or deload's working copy): only a `FINISHED` slot (`LINEAR_BLOCK_NOT_FINISHED`), the optional recovery step first, then a new block from the chosen reference (`continueLinearPeriodization`); the recommendation (`lpRecommendation`) is the frontend's to pre-select. **A block can start at any week (ROUT-20)**: the builder sends a state at the step the member chose (contracts' `startLinearPeriodization(ref, cycle, step)` or `lpAtStep`, which keeps the reference and block number and drops samples from that step on), and the server stores it like any other -- nothing here records or infers the weeks before it. A LIVE-17 correction refuses a changed load on an LP working set (`LINEAR_BLOCK_LOAD_FIXED`) and re-derives the slot from where the workout left it to where the corrected sets leave it -- a step undone or done, a block's estimate and notification recomputed -- while the routine still stands there, reporting the rest as `linearBlockKept`.

### Shared contracts

DTOs/enums are sourced from the published `@sunsteel/contracts` package rather than redefined — check `src/routines/dto/*` and `src/workouts/dto/*` for examples before adding new shapes. Do not switch the dependency to a local `file:` link: update `../sunnsteel-contracts`, publish a new registry version, and then bump this repository to that version. Publishing is a push to the contracts' `main`, never `npm login` -- see the workspace [`CLAUDE.md`](../CLAUDE.md).

**Response serialization boundary.** Read/mutation endpoints return the shared _response_ contract types (`Routine`, `WorkoutSession`, `UserProfile`, etc.), not raw Prisma results. Each domain has a mapper that is the single place converting Prisma `Date` → ISO string and asserting, at compile time, that the response matches the contract: `src/routines/routine.mapper.ts`, `src/workouts/workout-session.mapper.ts`, and `mapUserProfile`/inline mappers in `src/users/users.service.ts`. Mapper inputs are typed via `Prisma.*GetPayload<{ select: typeof SOME_SELECT }>` so a select/contract drift breaks the build. When adding an endpoint that returns a persisted entity, map it through (or add) one of these rather than returning the Prisma object directly.

**The rules of each feature live in [docs/domain-rules.md](docs/domain-rules.md)**: profile privacy and discovery, relationships and training partners, messages and their attachments, notifications and push, routine sharing, cloning and discovery, blocks, reports and moderation, plans, billing and the outbox, routine drafts and training reviews, account deletion and export, preferences, ranks, goals, onboarding, set kinds, warm-ups, supersets, body measurements, corrections, logged workouts, search, activity, reactions and comments, achievements and comebacks. Read the paragraph for a feature before changing it, and add a new feature's rules there.

### Runtime conventions

- `src/main.ts` polyfills `globalThis.crypto` via Node's `webcrypto` — this must stay as the very first thing in the file (before other imports run).
- **Sentry is loaded before anything it instruments (PLAT-02).** `main.ts` imports [src/observability/instrument.ts](src/observability/instrument.ts) right after the `crypto` polyfill and before Nest, Express, `pg` and Prisma, because the SDK instruments them as they are required; `SentryModule.forRoot()` is the first import of `AppModule`. **Without `SENTRY_DSN` nothing is initialised.** The instrument runs before `ConfigModule` loads `.env`, so it reads a local `.env`'s `SENTRY_*` values itself, never over the real environment. `sendDefaultPii` is off, incoming request bodies, cookies and query strings are not collected, and **every event and transaction passes [redact.ts](src/observability/redact.ts)**: every request header but a short allowlist, every captured header attribute, the query string and fragment of every URL and a share link's token go, and a user is named by id, never an email or a username (`SupabaseJwtStrategy` sets it after `getOrCreateUser`). The caller's address is kept, by the owner's decision of 2026-10-14. Measured without it, a transaction carried the raw `Authorization` header, so the rule is not optional. **Only requests are traced** (`tracesSampler`: `sentry.op` `http.server`), never the health check, the metrics scrape or the realtime stream -- the push and reminder sweeps would otherwise start a trace every few seconds; a request the browser traced keeps the browser's decision, and anything else is sampled at `SENTRY_TRACES_SAMPLE_RATE` (1 outside production, 0.2 in it by default). `AllExceptionsFilter` reports a 5xx and never a refusal. `SENTRY_ENVIRONMENT` names the environment and `RAILWAY_GIT_COMMIT_SHA` the release. Prisma spans carry parameterized SQL, never values. `scripts/observability.test.ts` holds the redaction, the sampler and the filter's reporting through a real SDK with a capturing transport. **`start:prod` runs `node --enable-source-maps`**, so a production stack trace names the TypeScript file and line (`health.controller.ts:25`) instead of the compiled `dist/*.js` (measured both ways against the real Sentry project); tsc output is not minified, so no upload is needed. The Sentry projects are `ezequiel-9k/sunnsteel-backend` and `ezequiel-9k/sunnsteel-frontend`. **A response of 401 to 404 or a redirect is never traced** -- the SDK's `dropSpansForIncomingRequestStatusCodes` default -- so a probe of a missing route or profile proves nothing; check tracing with a request that answers 2xx.
- Global route prefix is `api`; CORS origin comes from `FRONTEND_URL` env var (fallback `http://localhost:3000`).
- Global `ValidationPipe` has `transform: true` + implicit conversion, `whitelist: true`, `forbidNonWhitelisted: true` — DTO property types matter, and unknown request fields are rejected rather than ignored.
- **Text the server writes goes through `serverCopy` (I18N-06).** A push
  notification, the export's `omitted` list or anything else written with
  nobody's page open reads the recipient's `User.locale` through
  `recipientLocale` and takes its words from
  [src/i18n/server-copy.ts](src/i18n/server-copy.ts), in English **and**
  Spanish; English is the source and the fallback for a null or unknown
  language, and a failed language lookup must never stop the push.
  `scripts/server-copy.test.ts` holds both languages. Text a page renders is
  the frontend's to translate, and a refusal's text is a contracts code (next
  bullet), never a new English sentence here.
- **A refusal a member can meet carries a stable code (I18N-06).** Throw it
  as `new XException(apiError('CODE', params))` with `apiError` from
  `@sunsteel/contracts`: Nest keeps the rendered English as the exception's
  message, and `AllExceptionsFilter` answers `{ statusCode, message, code,
  params }`, so the frontend says it in the member's language and anything
  reading `message` sees exactly the English it saw before. The codes and
  their English live in contracts' `API_ERROR_MESSAGES` -- add a code there,
  never a literal here. A coded message survives production even on a 5xx
  (it is a vetted sentence, never an internal), and the throttler's own 429
  is answered as `RATE_LIMITED`. Validation a well-behaved client never
  triggers (cursors, DTO shape, ids of another account) keeps a bare English
  string on purpose. `scripts/api-errors.test.ts` fails when a coded sentence
  is thrown as a bare string.
- Global rate limiting via `ThrottlerGuard` (`src/app.module.ts`), keyed on
  the caller through `clientIp` ([src/common/client-ip.ts](src/common/client-ip.ts)) rather than the
  default `req.ip`. **Anything that needs the caller's address asks that
  function.** Behind Railway's edge `req.ip` is an internal hop that *rotates*
  between requests (measured 2026-09-22: `100.64.0.2` through `100.64.0.8` for
  one client), so keying on it spread a single caller across buckets and the
  limit was never reached. `clientIp` reads `X-Real-IP`, which that edge sets
  per request and **overwrites rather than appends**, so a client cannot supply
  it; off Railway the header is absent and the connection address is used.
  That trust is a property of Railway's edge, not of the header -- on a host
  that appends, the value becomes client-controlled. Do not reintroduce
  hand-parsing of `X-Forwarded-For`, and do not swap this for a `trust proxy`
  hop count: a count is a guess about topology that fails silently when a hop
  is added or removed (TD-46).
- Built-in endpoints: `GET /health`, `GET /metrics` (Prometheus, IP-allowlisted
  through the same `clientIp`; `METRICS_IP_ALLOWLIST` is unset in production, so
  the list is `127.0.0.1,::1` and no external caller can match it). Besides
  the default process metrics it carries `sunnsteel_realtime_open_streams`,
  the realtime streams open on that instance (PLAT-04).
- **The HTTP server outlasts Railway's edge** ([http-timeouts.ts](src/common/http-timeouts.ts)): `keepAliveTimeout` 65 s, `headersTimeout` 66 s, because the edge closes an idle connection after 60 s and the side that waits longer must be the server. At Node's 5 s default a request sent down a connection Node was closing was reset (PLAT-04). Do not lower it below the edge's.
- **There is one Prisma client**: `DatabaseModule` provides `DatabaseService` and every module imports `DatabaseModule`; a module that lists `DatabaseService` in its own `providers` gets a second client, with its own query engine and pool. Five did until 2026-11-30, and the app ran six; `scripts/connection-limits.test.ts` fails if one does again.
- **The Prisma pool is five connections** ([connection-limit.ts](src/database/connection-limit.ts)): `DatabaseService` adds `connection_limit=5` to a `DATABASE_URL` that names none, and a URL that names one wins, so production can resize it with a variable. Prisma's own default grows with the CPUs it sees, and the load test never had more than one busy. `DatabaseService` takes Prisma's options as an `@Optional()` argument; without that Nest looks for a provider of them and the app does not boot.

## Load testing (PLAT-04)

[docs/load-testing.md](docs/load-testing.md) holds the method, the numbers, the limits found and what was not verified; read it before changing anything here. The **Load test** workflow ([.github/workflows/load-test.yml](.github/workflows/load-test.yml)) runs k6 against a stack it builds on the runner -- a local Supabase for the synthetic members, the app's database, this commit's backend started as production starts it -- a `smoke` run daily and by hand, the `target`, `stress`, `soak` and `breakpoint` profiles by hand (`gh workflow run load-test.yml -f profile=target`). It is not part of the push's check suite, so it never holds up a deploy.

- **Never point it at production**: it holds real members and real charges. [loadtest/seed-members.mjs](loadtest/seed-members.mjs) refuses any host but localhost, and its `members.json` (generated passwords and tokens) is gitignored and never uploaded.
- **One virtual user is one member, never shared**, so a workout is never driven by two users at once. A member is its user's id, and k6 hands ids out across one process's scenarios in no fixed order, so members, streams and sign-ins are **three k6 processes** (`ROLE`); do not fold them back into one. Each member sends its own `X-Real-IP`, or the throttler (100 a minute per address) would answer 429 to the whole run.
- **The analytics tick drains** ([analytics-drain.ts](src/workouts/analytics/analytics-drain.ts)): batches back to back, each in its own transaction, until there is no work, a batch fails, or `ANALYTICS_TICK_BUDGET_MS` (4 s, under the 5 s interval) has passed. One batch a tick left 735 of 810 new accounts answering 503 on progress for a whole 25-minute run; do not go back to it.

## Closing a slice

The order the gates run in, and what each one is the only owner of. The steps
common to both apps are in the workspace [`CLAUDE.md`](../CLAUDE.md); these are this repository's.

1. **Contracts**, only when a shared shape changed: publish first, then install that version here (workspace `AGENTS.md`).
2. **`npm run verify`, once, at the end**, with the dev server stopped. While iterating run `npm run lint`, `npm run typecheck` and `npm test`; the gate re-runs all of them plus the build and the build-import check. **The test tally is in `verify`'s own output** — do not run `npm test` again to read it.
3. **Migration**: `npx prisma migrate deploy` (and `npx prisma generate`) with the dev server stopped — it holds the Prisma query-engine DLL — and register the file in `scripts/prepare-analytics-test-db.ts` in the same change. CI's `migrations` job applies the whole chain to an empty Postgres with `migrate deploy`, then `migrate status`, then `migrate deploy` again. Production runs `migrate deploy` as Railway's pre-deploy command before every deploy (Database, above), so a migration that fails there aborts that deploy and the running version keeps serving.
4. **Real-stack checks** against the running server, for what a Node test structurally cannot reach: Prisma `where` clauses, JSON-path filters, the order authorization runs in, cursors over real rows. A rule already covered by a pure test does not need a second assertion over HTTP. **A script that writes to the deployment database is never committed** — it is written, run, and deleted, so nobody can run it by accident later.
5. **Never write files in this repository while the frontend's `ui:regression` sweep is running.** `npm run start:dev` watches the tree and restarts; a restart mid-sweep fails every case in flight with the backend unreachable, and the run has to be discarded.
6. **Onboarding** (ONBOARD-01): a feature that adds a first-run choice gets a step in the frontend's `lib/onboarding/steps.ts` registry, with the next version, or the closure records why not; the server only stores how far an account has come ([docs/domain-rules.md](docs/domain-rules.md)).
7. **Docs**: as in the workspace `AGENTS.md`, plus [docs/domain-rules.md](docs/domain-rules.md) when a feature's rules changed.
8. **Ship it once it is proven**: the workspace `AGENTS.md` has the rule (push without asking once every check passed, backend before a frontend that needs it, then confirm CI and that the Railway deployment reached `SUCCESS`).

## Code style

- Match the surrounding file's formatting (tabs/spaces and semicolon usage vary across existing files).

## Documentation

The previous backend-local `docs/` folder was removed because it had drifted from the code (see the progression-scheme mismatch above); do not recreate implementation assumptions from memory of it. The current [docs/domain-rules.md](docs/domain-rules.md) is a different thing: the feature rules moved out of this file, held to this file's standard. Source plus these two files are the trustworthy backend reference. [docs/load-testing.md](docs/load-testing.md) is a record of measurements (PLAT-04): each number belongs to a dated run, not to the code as it stands.

The product vision, the canonical roadmap (`../sunnsteel-frontend/docs/roadmaps/product-roadmap.md`) with its **In-flight work** table, and the shared workspace documents (`../FEATURES.md`, `../TECH_STACK.md`, `../ARCHITECTURE.md`) are covered in the workspace [`CLAUDE.md`](../CLAUDE.md): read it before starting a roadmap item. Update those documents in the same change when backend work ships a feature, changes a dependency/CI/build script, or changes an architecture decision recorded in this file. Backend implementation guidance still comes from source plus this file.

`CLAUDE.md` is the Claude Code-facing twin of this file. **Keep the two in sync**: if you change one, mirror the change in the other.
