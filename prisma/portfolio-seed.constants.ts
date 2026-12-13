import { v5 as uuidv5 } from 'uuid'

/**
 * Shared identity rules for the portfolio seed.
 *
 * No table has a "seeded" column, so instead of adding a migration purely for
 * demo data every row this seed writes gets a **deterministic** id derived from
 * a fixed namespace. That makes the seed idempotent (a re-run addresses exactly
 * the same rows) and makes teardown unambiguous: anything whose id is not
 * reproducible from this namespace was not created by us and is left alone.
 */
export const PORTFOLIO_SEED_NAMESPACE = '3f1a7c60-9d24-5b8e-a7f3-2c5d8e1b40aa'

/** Bumping this abandons every previously seeded id — tear down first. */
export const SEED_VERSION = 'v1'

/**
 * Fabricated peer accounts live on a domain that cannot receive mail and can
 * never collide with a real Supabase signup. Teardown uses it as a second,
 * independent check alongside the deterministic ids.
 */
export const SEED_EMAIL_DOMAIN = 'seed.sunnsteel.invalid'

export function seedId(...parts: (string | number)[]): string {
	return uuidv5(
		[SEED_VERSION, ...parts.map(String)].join(':'),
		PORTFOLIO_SEED_NAMESPACE,
	)
}

/** Stable ids for the two routines attached to the real user. */
export const ROUTINE_IDS = {
	active: seedId('routine', 'upper-lower'),
	legacy: seedId('routine', 'full-body'),
} as const

/**
 * PROG-12: the owner's seeded body entries, one a week, by how many days ago
 * each is dated. The latest is two days old, so it is never "tomorrow" in the
 * member's time zone while the machine's date is already a day ahead.
 */
export const BODY_ENTRY_DAYS_AGO = Array.from(
	{ length: 12 },
	(_, week) => 2 + week * 7,
)

/** Their ids, which is how a reset tells them from entries a person logged. */
export const BODY_ENTRY_IDS = BODY_ENTRY_DAYS_AGO.map((daysAgo) =>
	seedId('body-entry', daysAgo),
)

/** The seed's analytics generation on an account, deleted on teardown. */
export const projectionIdFor = (userId: string) => seedId('projection', userId)

/**
 * The account the portfolio data is attached to: the local test account the
 * sweep and agents sign in as (`e2e-sweep@sunnsteel.test`, 2026-11-28), so the
 * capture and the sweep photograph a full account. Its display name shows on
 * the dashboard frame. `SEED_OWNER_EMAIL` still overrides it.
 */
export const OWNER_EMAIL =
	process.env.SEED_OWNER_EMAIL ?? 'e2e-sweep@sunnsteel.test'

export const MANIFEST_PATH = 'prisma/.portfolio-seed-manifest.json'

export interface SeedManifest {
	seedVersion: string
	generatedAt: string
	ownerUserId: string
	ownerEmail: string
	routineIds: string[]
	peerUserIds: string[]
	/**
	 * The owner's analytics settings before the first seed run, so teardown can
	 * put an account that never had analytics back the way it was.
	 */
	ownerBefore?: { timeZone: string | null; hadProjection: boolean }
	counts: Record<string, number>
}
