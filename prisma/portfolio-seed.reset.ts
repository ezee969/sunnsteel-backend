import { PrismaClient } from '@prisma/client'

import { removeSeededAnalytics } from './portfolio-seed.analytics'
import {
	BODY_ENTRY_IDS,
	ROUTINE_IDS,
	SEED_EMAIL_DOMAIN,
	projectionIdFor,
} from './portfolio-seed.constants'

export interface ResetCounts {
	setLogs: number
	workoutSessions: number
	routines: number
	trainingEvents: number
	personalRecords: number
	notifications: number
	projections: number
	follows: number
	reports: number
	conversations: number
	bodyMeasurements: number
	users: number
}

/**
 * Removes everything a previous seed run created, and nothing else.
 *
 * Two independent signals identify seeded rows, and a row only has to match one
 * of them: the deterministic routine and projection ids, and the unroutable
 * peer email domain. The real user account is never deleted -- only the
 * routines hanging off it and the analytics rows its seeded sessions derived.
 *
 * Deletion order is load-bearing. `SetLog.routineExercise` is a required
 * relation with no `onDelete` rule, so Postgres restricts it: dropping a
 * routine while its set logs still exist raises a foreign-key error. Logs go
 * first, then sessions, then the routine cascades the rest of its tree. Peer
 * accounts cascade their own events, records, projections and profile rows.
 *
 * This leaves the owner without an active analytics generation when the seed
 * had provided it; callers decide whether to rebuild one.
 */
export async function resetPortfolioSeed(
	prisma: PrismaClient,
	ownerId: string | null,
): Promise<ResetCounts> {
	const peers = await prisma.user.findMany({
		where: { email: { endsWith: `@${SEED_EMAIL_DOMAIN}` } },
		select: { id: true },
	})
	const peerIds = peers.map((peer) => peer.id)

	const peerRoutines = peerIds.length
		? await prisma.routine.findMany({
				where: { userId: { in: peerIds } },
				select: { id: true },
			})
		: []

	const routineIds = [
		...new Set([
			ROUTINE_IDS.active,
			ROUTINE_IDS.legacy,
			...peerRoutines.map((routine) => routine.id),
		]),
	]

	const analytics = ownerId
		? await removeSeededAnalytics(
				prisma,
				ownerId,
				(
					await prisma.workoutSession.findMany({
						where: {
							userId: ownerId,
							routineId: { in: [ROUTINE_IDS.active, ROUTINE_IDS.legacy] },
						},
						select: { id: true },
					})
				).map((session) => session.id),
				projectionIdFor(ownerId),
			)
		: {
				trainingEvents: 0,
				personalRecords: 0,
				notifications: 0,
				projections: 0,
			}

	const setLogs = await prisma.setLog.deleteMany({
		where: { session: { routineId: { in: routineIds } } },
	})
	const workoutSessions = await prisma.workoutSession.deleteMany({
		where: { routineId: { in: routineIds } },
	})
	const routines = await prisma.routine.deleteMany({
		where: { id: { in: routineIds } },
	})

	const follows = peerIds.length
		? await prisma.userFollow.deleteMany({
				where: {
					OR: [
						{ followerId: { in: peerIds } },
						{ followingId: { in: peerIds } },
					],
				},
			})
		: { count: 0 }

	// TRUST-04 reports. A report filed *by* a peer cascades with the account,
	// but `MemberReport.subjectId` is a plain string rather than a relation, so
	// a report *about* a peer or their routine would outlive them and sit in
	// the moderation queue pointing at nothing. Both directions go explicitly.
	const reportSubjects = [...peerIds, ...routineIds]
	const reports = reportSubjects.length
		? await prisma.memberReport.deleteMany({
				where: {
					OR: [
						{ reporterId: { in: peerIds } },
						{ subjectId: { in: reportSubjects } },
					],
				},
			})
		: { count: 0 }

	// Notifications addressed to the real owner do not cascade through their
	// recipient. Remove peer-authored portfolio rows before deleting the peers.
	const peerNotifications = peerIds.length
		? await prisma.notification.deleteMany({
				where: { actorId: { in: peerIds } },
			})
		: { count: 0 }

	// MSG-01: a conversation with a peer. Deleting the peer would leave the
	// owner an emptied one with "Deleted member", so it goes first, whole.
	const conversations = peerIds.length
		? await prisma.conversation.deleteMany({
				where: { participants: { some: { userId: { in: peerIds } } } },
			})
		: { count: 0 }

	// PROG-12: only the entries this seed dated. One the account logged on the
	// same day kept its own id, so it is not among these and stays.
	const bodyMeasurements = await prisma.bodyMeasurement.deleteMany({
		where: { id: { in: BODY_ENTRY_IDS } },
	})

	const users = peerIds.length
		? await prisma.user.deleteMany({ where: { id: { in: peerIds } } })
		: { count: 0 }

	return {
		setLogs: setLogs.count,
		workoutSessions: workoutSessions.count,
		routines: routines.count,
		...analytics,
		notifications: analytics.notifications + peerNotifications.count,
		follows: follows.count,
		reports: reports.count,
		conversations: conversations.count,
		bodyMeasurements: bodyMeasurements.count,
		users: users.count,
	}
}
