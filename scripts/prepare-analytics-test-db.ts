import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';

// Joining SQL files; named so a later patch cannot mangle an escape.
const NEWLINE = String.fromCharCode(10);

/** Prepare only an explicitly opted-in, empty, isolated local test database. */
async function main() {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (
    process.env.ANALYTICS_TEST_DATABASE !== 'isolated' ||
    url.hostname !== '127.0.0.1' ||
    url.pathname !== '/td27_test'
  ) {
    throw new Error(
      'Expected ANALYTICS_TEST_DATABASE=isolated and a loopback /td27_test database',
    );
  }
  const db = new PrismaClient();
  try {
    const tables = await db.$queryRaw<
      Array<{ tablename: string }>
    >`SELECT tablename FROM pg_tables WHERE schemaname='public'`;
    if (tables.length)
      throw new Error(
        'The test database must be empty; existing data is never reset',
      );
  } finally {
    await db.$disconnect();
  }
  const directory = mkdtempSync(join(tmpdir(), 'td27-schema-'));
  const sqlFile = join(directory, 'schema.sql');
  const prisma = (...args: string[]) =>
    execFileSync(
      process.execPath,
      ['node_modules/prisma/build/index.js', ...args],
      { windowsHide: true, stdio: 'pipe' },
    );
  try {
    prisma(
      'migrate',
      'diff',
      '--from-empty',
      '--to-schema-datamodel',
      'scripts/fixtures/analytics-before.prisma',
      '--script',
      '--output',
      sqlFile,
    );
    writeFileSync(
      sqlFile,
      readFileSync(sqlFile, 'utf8') +
        '\n' +
        readFileSync(
          'prisma/migrations/20250925150000_enforce_single_active_session/migration.sql',
          'utf8',
        ) +
        '\n' +
        readFileSync(
          'prisma/migrations/20260906180000_analytics_expand/migration.sql',
          'utf8',
				) +
				'\n' +
				readFileSync(
					'prisma/migrations/20260909090000_progression_changed_event/migration.sql',
					'utf8',
				) +
				'\n' +
				readFileSync(
					'prisma/migrations/20260909150000_unique_usernames/migration.sql',
					'utf8',
				) +
				'\n' +
				readFileSync(
					'prisma/migrations/20260909200000_profile_privacy/migration.sql',
					'utf8',
				) +
				'\n' +
				readFileSync(
					'prisma/migrations/20260909210000_profile_details/migration.sql',
					'utf8',
				) +
				'\n' +
				readFileSync(
					'prisma/migrations/20260909220000_training_identity/migration.sql',
					'utf8',
				) +
				'\n' +
				readFileSync(
					'prisma/migrations/20260910120000_profile_discovery/migration.sql',
					'utf8',
				) +
				'\n' +
				// SOC-07: `SessionShare`. The analytics fixture predates it and no
				// analytics test reads it, but later migrations ALTER the table --
				// TRUST-04 adds its hide column -- so the curated chain has to carry
				// it to stay self-consistent. Leaving it out failed CI with P1014,
				// "the underlying table for model SessionShare does not exist".
				readFileSync(
					'prisma/migrations/20260913180000_session_shares/migration.sql',
					'utf8',
				) +
				'\n' +
				// EXER-09: the integration test creates Exercise rows, and the
				// generated client selects every Exercise column.
				readFileSync(
					'prisma/migrations/20260913200000_exercise_metadata/migration.sql',
					'utf8',
				) +
				'\n' +
				// LIVE-11: the generated client selects the substitutions column.
				readFileSync(
					'prisma/migrations/20260914090000_session_exercise_substitutions/migration.sql',
					'utf8',
				) +
				'\n' +
				// ACH-01: analytics writes and reads the new event values.
				readFileSync(
					'prisma/migrations/20260914103000_milestone_achievements/migration.sql',
					'utf8',
				) +
				'\n' +
				// EXER-07: keeps the isolated schema aligned with the generated client.
				readFileSync(
					'prisma/migrations/20260914160000_starred_exercises/migration.sql',
					'utf8',
				) +
				'\n' +
				// PREF-05: the generated client selects every User column.
				readFileSync(
					'prisma/migrations/20260914210000_plateau_min_sessions/migration.sql',
					'utf8',
				) +
				'\n' +
				// ROUT-11: rotation routines and day names.
				readFileSync(
					'prisma/migrations/20260914230000_rotation_routines/migration.sql',
					'utf8',
				) +
				'\n' +
				// SCHED-07: planned rest weekdays on routines.
				readFileSync(
					'prisma/migrations/20260915090000_routine_rest_days/migration.sql',
					'utf8',
				) +
				'\n' +
				// ROUT-08: routine versions.
				readFileSync(
					'prisma/migrations/20260915150000_routine_versions/migration.sql',
					'utf8',
				) +
				'\n' +
				// SCHED-06: rotation training weekdays.
				readFileSync(
					'prisma/migrations/20260915170000_rotation_weekdays/migration.sql',
					'utf8',
				) +
				'\n' +
				// SCHED-04: schedule overrides.
				readFileSync(
					'prisma/migrations/20260915190000_schedule_overrides/migration.sql',
					'utf8',
				) +
				'\n' +
				// SCHED-05: skipped occurrences.
				readFileSync(
					'prisma/migrations/20260915210000_schedule_skip/migration.sql',
					'utf8',
				) +
				'\n' +
				// NOTIF-01: notifications.
				readFileSync(
					'prisma/migrations/20260915230000_notifications/migration.sql',
					'utf8',
				) +
				'\n' +
				// PROF-07: ordered featured profile selections.
				readFileSync(
					'prisma/migrations/20260916090000_featured_profile_items/migration.sql',
					'utf8',
				) +
				'\n' +
				// NOTIF-08/NOTIF-03: push subscriptions and scheduled alerts.
				readFileSync(
					'prisma/migrations/20260917074329_push_delivery/migration.sql',
					'utf8',
				) +
				'\n' +
				// NOTIF-05/NOTIF-04: notification controls and the reminder time.
				readFileSync(
					'prisma/migrations/20260917140000_notification_preferences/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// NOTIF-06: the streak-at-risk category.
				readFileSync(
					'prisma/migrations/20260917170000_streak_at_risk_category/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// ROUT-04: routine visibility and share links.
				readFileSync(
					'prisma/migrations/20260917200000_routine_sharing/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// PROF-08: the ROUTINE featured-item kind.
				readFileSync(
					'prisma/migrations/20260918090000_featured_routine_kind/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// PROF-10/ROUT-06: blocks, reports and clone lineage.
				readFileSync(
					'prisma/migrations/20260918140000_blocks_reports_lineage/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// ROUT-07: owner-declared routine goal and experience level.
				readFileSync(
					'prisma/migrations/20260919100000_routine_classification/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// SOC-03/SOC-04: activity sharing defaults, overrides and sharedAt.
				readFileSync(
					'prisma/migrations/20260919120000_activity_sharing/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// SOC-05: themed reactions on an activity entry.
				readFileSync(
					'prisma/migrations/20260920120000_activity_reactions/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// TRUST-04: the moderator flag, report review state, the hide
				// columns and the append-only enforcement log.
				readFileSync(
					'prisma/migrations/20260920160000_moderation_foundation/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// SOC-06: comments on an activity entry, plus the COMMENT report
				// kind and the ACTIVITY_COMMENT notification kind.
				readFileSync(
					'prisma/migrations/20260921140000_activity_comments/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// SOC-08: mutual partnerships and their independent grants.
				readFileSync(
					'prisma/migrations/20260922110000_training_partners/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// TD-47: drops the pre-Supabase auth storage. The curated chain
				// above never created those tables, so only the User.password
				// drop does anything here -- and it must, because the generated
				// client no longer knows that column.
				readFileSync(
					'prisma/migrations/20260922140000_drop_legacy_auth/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// SOC-09: fixed training-partner encouragement notifications.
				readFileSync(
					'prisma/migrations/20260922180000_partner_encouragement/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// ROUT-09: immutable, dated routine-setup revisions.
				readFileSync(
					'prisma/migrations/20260923120000_routine_training_blocks/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// LIVE-17: saved corrections of finished workouts.
				readFileSync(
					'prisma/migrations/20260923160000_session_corrections/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// LIVE-16: the generated client selects the exercise-notes column.
				readFileSync(
					'prisma/migrations/20260923190000_session_exercise_notes/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// ROUT-15: block working-copy days and the block a session trained.
				readFileSync(
					'prisma/migrations/20260923210000_training_block_execution/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// ROUT-16: deload overrides, their working-copy days and the session columns.
				readFileSync(
					'prisma/migrations/20260924090000_deload_overrides/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// NOTIF-07: partner activity opt-ins and durable push claims.
				readFileSync(
					'prisma/migrations/20260924100000_partner_activity_alerts/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// LIVE-12: set kinds on prescribed sets and set logs.
				readFileSync(
					'prisma/migrations/20260924200000_set_kinds/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// LIVE-20: warm-ups that follow the working load.
				readFileSync(
					'prisma/migrations/20260925090000_warm_ups_follow_load/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// EXER-06: custom exercises and the cascades they need.
				readFileSync(
					'prisma/migrations/20260925200000_custom_exercises/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// ROUT-12: supersets and circuits.
				readFileSync(
					'prisma/migrations/20260926100000_exercise_groups/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// PROG-12: body measurements.
				readFileSync(
					'prisma/migrations/20260927100000_body_measurements/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// DASH-05 / PREF-03: the dashboard layout.
				readFileSync(
					'prisma/migrations/20260927140000_dashboard_layout/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// I18N-02: the account's language.
				readFileSync(
					'prisma/migrations/20260928190000_user_locale/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// ACH-10: who may see the rank.
				readFileSync(
					'prisma/migrations/20261001100000_rank_visibility/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// NAV-03: recent search results.
				readFileSync(
					'prisma/migrations/20261004100000_recent_searches/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// TD-58: stale record events left by a replay.
				readFileSync(
					'prisma/migrations/20261004120000_stale_record_events/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// PREF-04: week start and length unit.
				readFileSync(
					'prisma/migrations/20261004140000_regional_preferences/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// ACH-06: goal suggestions set aside.
				readFileSync(
					'prisma/migrations/20261004160000_goal_suggestion_dismissals/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// ONBOARD-01: onboarding progress.
				readFileSync(
					'prisma/migrations/20261004180000_onboarding/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// MSG-06: realtime change signals.
				readFileSync(
					'prisma/migrations/20261005100000_realtime_signals/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// ROUT-17: the 8-week linear periodization block.
				readFileSync(
					'prisma/migrations/20261005120000_linear_periodization/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// MSG-01: direct messages.
				readFileSync(
					'prisma/migrations/20261005140000_direct_messages/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// MSG-09: reporting and moderation of messages.
				readFileSync(
					'prisma/migrations/20261006100000_message_moderation/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// MSG-03: unread state.
				readFileSync(
					'prisma/migrations/20261006140000_unread_state/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// MSG-02: message requests.
				readFileSync(
					'prisma/migrations/20261006180000_message_requests/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// MSG-08: message notifications.
				readFileSync(
					'prisma/migrations/20261006200000_message_notifications/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// MSG-07: a routine in a message.
				readFileSync(
					'prisma/migrations/20261007100000_message_attachments/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// MSG-10: a workout in a message.
				readFileSync(
					'prisma/migrations/20261007140000_message_workouts/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// MSG-11: a personal record in a message.
				readFileSync(
					'prisma/migrations/20261007180000_message_records/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// LIVE-23: workouts logged later.
				readFileSync(
					'prisma/migrations/20261011200000_logged_workouts/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// Hip adduction and abduction movement patterns.
				readFileSync(
					'prisma/migrations/20261014120000_hip_adduction_abduction/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// MSG-12: an earned milestone in a message.
				readFileSync(
					'prisma/migrations/20261014140000_message_achievements/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// MSG-13: a comeback in a message.
				readFileSync(
					'prisma/migrations/20261014160000_message_comebacks/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// MSG-14: a month of training in a message.
				readFileSync(
					'prisma/migrations/20261014180000_message_progress/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// LIVE-24: a correction's end time.
				readFileSync(
					'prisma/migrations/20261015100000_correction_end_time/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// BILL-01: plans and entitlements.
				readFileSync(
					'prisma/migrations/20261017100000_plans_and_entitlements/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// BILL-02: the founding-member grants.
				readFileSync(
					'prisma/migrations/20261021100000_founding_member_grants/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// PLAT-01: the outbox.
				readFileSync(
					'prisma/migrations/20261022120000_outbox/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// BILL-03: checkout attempts.
				readFileSync(
					'prisma/migrations/20261023100000_checkout_attempts/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// INTEL-03: the model usage ledger.
				readFileSync(
					'prisma/migrations/20261101120000_ai_usage/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// BILL-04: the subscription lifecycle.
				readFileSync(
					'prisma/migrations/20261110100000_subscription_lifecycle/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// BILL-07: consumer-law requests.
				readFileSync(
					'prisma/migrations/20261118120000_consumer_requests/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// INTEL-04: the ledger's NOT_ENOUGH status.
				readFileSync(
					'prisma/migrations/20261120100000_training_review_ledger/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// LIVE-26: myo-rep match.
				readFileSync(
					'prisma/migrations/20261123120000_myo_rep_match/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// ACH-12: the rank's counted sessions and its ledger.
				readFileSync(
					'prisma/migrations/20261127100000_rank_reached_event/migration.sql',
					'utf8',
				) +
				NEWLINE +
				readFileSync(
					'prisma/migrations/20261127100100_rank_evidence/migration.sql',
					'utf8',
				) +
				NEWLINE +
				// ACH-13: the rank title style.
				readFileSync(
					'prisma/migrations/20261128120000_rank_title_style/migration.sql',
					'utf8',
				),
    );
    prisma(
      'db',
      'execute',
      '--file',
      sqlFile,
      '--url',
      process.env.DATABASE_URL!,
    );
    console.log(
      'Isolated analytics database prepared with the legacy schema and analytics migrations.',
    );
  } finally {
    try {
      unlinkSync(sqlFile);
    } finally {
      rmdirSync(directory);
    }
  }
}
void main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
