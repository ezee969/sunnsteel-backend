import { Injectable, NotFoundException } from "@nestjs/common";
import {
  ACCOUNT_EXPORT_FORMAT,
  ACCOUNT_EXPORT_VERSION,
  type AccountExportMember,
  type AccountExportV1,
  type SessionSetCorrection,
  apiError,
} from "@sunsteel/contracts";
import { DatabaseService } from "../database/database.service";
import { SERVER_COPY, serverCopy } from "../i18n/server-copy";
import { ROUTINE_WITH_DAYS_SELECT } from "../routines/routine.selects";
import { toRoutineResponse } from "../routines/routine.mapper";
import { readRoutineSetup } from "../routines/routine-versions";
import { buildWorkoutSessionSelect } from "../workouts/workout-session.selects";
import { toWorkoutSessionResponse } from "../workouts/workout-session.mapper";
import { correctionEndTime } from "../workouts/session-correction-rules";
import { UsersService } from "./users.service";
import {
  BODY_MEASUREMENT_SELECT,
  entryValues,
  rowDate,
} from "./body-measurement-rules";

const MEMBER_SELECT = { username: true, name: true } as const;

/**
 * What the export leaves out on purpose, written into the file so a reader
 * does not have to guess whether something is missing or was never kept. In
 * the account's language (I18N-06); this is the English source.
 */
export const ACCOUNT_EXPORT_OMITTED = SERVER_COPY.en.exportOmitted;

const iso = (date: Date) => date.toISOString();

/**
 * EXPORT-01. One read-only pass over everything the member owns, mapped
 * through the same selects and mappers the app serves -- `toRoutineResponse`,
 * `toWorkoutSessionResponse`, the profile read -- so the file cannot describe
 * a routine or a workout differently from the screens that showed it.
 *
 * Every query is keyed on the member's id and nothing is written. The member
 * is the only reader, so there is no privacy rule to apply beyond never
 * including anyone else's email or credentials.
 */
@Injectable()
export class AccountExportService {
  constructor(
    private readonly db: DatabaseService,
    private readonly users: UsersService,
  ) {}

  async exportAccount(userId: string): Promise<AccountExportV1> {
    const user = await this.db.user.findUnique({
      where: { id: userId },
      select: {
        email: true,
        locale: true,
        timeZone: true,
        weekStartsOn: true,
        lengthUnit: true,
        rankTitleStyle: true,
        onboardingCompletedVersion: true,
        onboardingStepsDone: true,
        plateauMinSessions: true,
        notifyRestAlert: true,
        notifyTrainingReminder: true,
        notifyStreakAtRisk: true,
        notifyPartnerSession: true,
        notifyPartnerAchievement: true,
        quietHoursStartMinute: true,
        quietHoursEndMinute: true,
        reminderMinuteOfDay: true,
      },
    });
    if (!user) throw new NotFoundException(apiError("ACCOUNT_NOT_FOUND"));
    const account = await this.users.findByEmail(user.email);
    if (!account) throw new NotFoundException(apiError("ACCOUNT_NOT_FOUND"));

    const [
      routines,
      versions,
      sessions,
      records,
      events,
      goals,
      bodyMeasurements,
      locations,
      overrides,
      stars,
      customExercises,
      following,
      followers,
      blocked,
      partnerships,
      comments,
      reactions,
      reports,
      sharingDefaults,
      entryOverrides,
      corrections,
      recentSearches,
      goalSuggestionDismissals,
      messagesSent,
      entitlementGrants,
      subscriptions,
      checkoutAttempts,
      aiUsageRecords,
    ] = await Promise.all([
      this.db.routine.findMany({
        where: { userId },
        select: ROUTINE_WITH_DAYS_SELECT,
        orderBy: { createdAt: "asc" },
      }),
      this.db.routineVersion.findMany({
        where: { routine: { userId } },
        select: {
          routineId: true,
          number: true,
          name: true,
          kind: true,
          createdAt: true,
          setup: true,
        },
        orderBy: [{ routineId: "asc" }, { number: "asc" }],
      }),
      this.db.workoutSession.findMany({
        where: { userId },
        select: buildWorkoutSessionSelect(true),
        orderBy: { startedAt: "asc" },
      }),
      this.db.personalRecord.findMany({
        where: { userId },
        orderBy: { achievedAt: "asc" },
      }),
      this.db.trainingEvent.findMany({
        where: { userId },
        select: {
          type: true,
          occurredAt: true,
          sessionId: true,
          schemaVersion: true,
          payload: true,
        },
        orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
      }),
      this.db.measurableGoal.findMany({
        where: { userId },
        orderBy: { createdAt: "asc" },
      }),
      this.db.bodyMeasurement.findMany({
        where: { userId },
        select: BODY_MEASUREMENT_SELECT,
        orderBy: { date: "asc" },
      }),
      this.db.trainingLocationPreference.findMany({
        where: { userId },
        orderBy: { createdAt: "asc" },
      }),
      this.db.scheduleOverride.findMany({
        where: { userId },
        orderBy: { date: "asc" },
      }),
      this.db.starredExercise.findMany({
        where: { userId },
        select: {
          createdAt: true,
          exercise: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: "asc" },
      }),
      // EXER-06: the member's own exercises, archived ones included.
      this.db.exercise.findMany({
        where: { ownerId: userId },
        select: {
          id: true,
          name: true,
          primaryMuscles: true,
          secondaryMuscles: true,
          equipmentRequired: true,
          movementPattern: true,
          mechanic: true,
          note: true,
          archivedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: "asc" },
      }),
      this.db.userFollow.findMany({
        where: { followerId: userId },
        select: { createdAt: true, following: { select: MEMBER_SELECT } },
        orderBy: { createdAt: "asc" },
      }),
      this.db.userFollow.findMany({
        where: { followingId: userId },
        select: { createdAt: true, follower: { select: MEMBER_SELECT } },
        orderBy: { createdAt: "asc" },
      }),
      this.db.userBlock.findMany({
        where: { blockerId: userId },
        select: { createdAt: true, blocked: { select: MEMBER_SELECT } },
        orderBy: { createdAt: "asc" },
      }),
      this.db.trainingPartnership.findMany({
        where: { OR: [{ requesterId: userId }, { recipientId: userId }] },
        select: {
          status: true,
          requesterId: true,
          createdAt: true,
          acceptedAt: true,
          requester: { select: MEMBER_SELECT },
          recipient: { select: MEMBER_SELECT },
        },
        orderBy: { createdAt: "asc" },
      }),
      this.db.activityComment.findMany({
        where: { userId },
        select: {
          entryKey: true,
          body: true,
          createdAt: true,
          author: { select: MEMBER_SELECT },
        },
        orderBy: { createdAt: "asc" },
      }),
      this.db.activityEntryReaction.findMany({
        where: { userId },
        select: {
          entryKey: true,
          reaction: true,
          createdAt: true,
          author: { select: MEMBER_SELECT },
        },
        orderBy: { createdAt: "asc" },
      }),
      this.db.memberReport.findMany({
        where: { reporterId: userId },
        select: {
          subjectKind: true,
          reason: true,
          details: true,
          status: true,
          createdAt: true,
        },
        orderBy: { createdAt: "asc" },
      }),
      this.db.activitySharingDefault.findMany({
        where: { userId },
        select: { type: true, audience: true },
        orderBy: { type: "asc" },
      }),
      this.db.activityEntryOverride.findMany({
        where: { userId },
        select: { entryKey: true, audience: true },
        orderBy: { entryKey: "asc" },
      }),
      // LIVE-17: the trail of corrections, so the file says what was changed.
      this.db.sessionCorrection.findMany({
        where: { userId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      // NAV-03: the results the member last opened from search.
      this.db.recentSearch.findMany({
        where: { userId },
        orderBy: { openedAt: "desc" },
      }),
      // ACH-06: goal suggestions set aside with "Not now".
      this.db.goalSuggestionDismissal.findMany({
        where: { userId },
        orderBy: { dismissedAt: "desc" },
      }),
      // MSG-01: what the member wrote and has not deleted. Messages written
      // to them belong to their authors.
      this.db.message.findMany({
        where: { senderId: userId, deletedAt: null },
        select: {
          conversationId: true,
          body: true,
          attachmentKind: true,
          attachmentId: true,
          createdAt: true,
          conversation: {
            select: {
              participants: {
                where: { userId: { not: userId } },
                select: { user: { select: MEMBER_SELECT } },
              },
            },
          },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      // BILL-01: every plan grant, revoked and expired ones included.
      this.db.entitlementGrant.findMany({
        where: { userId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      this.db.subscription.findMany({
        where: { userId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      this.db.checkoutAttempt.findMany({
        where: { userId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      // INTEL-03: each model call; what the member typed is never stored.
      this.db.aiUsageRecord.findMany({
        where: { userId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
    ]);
    // Another member is named by username, never by id, as everywhere in the
    // file; one whose account is gone has nothing left to name.
    const recentMemberIds = recentSearches
      .filter((row) => row.kind === "MEMBER")
      .map((row) => row.targetId);
    const recentMembers = new Map(
      (recentMemberIds.length
        ? await this.db.user.findMany({
            where: { id: { in: recentMemberIds } },
            select: { id: true, username: true },
          })
        : []
      ).map((row) => [row.id, row.username]),
    );

    const member = (m: {
      username: string;
      name: string;
    }): AccountExportMember => ({
      username: m.username,
      name: m.name,
    });
    const versionsByRoutine = new Map<string, typeof versions>();
    for (const version of versions) {
      const list = versionsByRoutine.get(version.routineId) ?? [];
      list.push(version);
      versionsByRoutine.set(version.routineId, list);
    }

    return {
      format: ACCOUNT_EXPORT_FORMAT,
      formatVersion: ACCOUNT_EXPORT_VERSION,
      exportedAt: new Date().toISOString(),
      weightsAreKilograms: true,
      account,
      preferences: {
        notifications: {
          restAlert: user.notifyRestAlert,
          trainingReminder: user.notifyTrainingReminder,
          streakAtRisk: user.notifyStreakAtRisk,
          partnerSession: user.notifyPartnerSession,
          partnerAchievement: user.notifyPartnerAchievement,
          quietHours:
            user.quietHoursStartMinute !== null &&
            user.quietHoursEndMinute !== null
              ? {
                  startMinute: user.quietHoursStartMinute,
                  endMinute: user.quietHoursEndMinute,
                }
              : null,
          reminderMinuteOfDay: user.reminderMinuteOfDay,
        },
        timeZone: user.timeZone,
        weekStartsOn: user.weekStartsOn,
        lengthUnit: user.lengthUnit,
        rankTitleStyle: user.rankTitleStyle,
        onboarding: {
          completedVersion: user.onboardingCompletedVersion,
          stepsDone: user.onboardingStepsDone,
        },
        plateauMinSessions: user.plateauMinSessions,
        activitySharingDefaults: sharingDefaults,
        activityEntryAudiences: entryOverrides,
      },
      routines: routines.map((routine) => ({
        routine: toRoutineResponse(routine),
        versions: (versionsByRoutine.get(routine.id) ?? []).map((version) => ({
          number: version.number,
          name: version.name,
          kind: version.kind,
          createdAt: iso(version.createdAt),
          setup: readRoutineSetup(version.setup),
        })),
      })),
      workouts: sessions.map((session) => toWorkoutSessionResponse(session)),
      workoutCorrections: corrections.map((correction) => ({
        id: correction.id,
        sessionId: correction.sessionId,
        createdAt: correction.createdAt.toISOString(),
        changes: correction.changes as unknown as SessionSetCorrection[],
        endedAt: correctionEndTime(correction),
      })),
      personalRecords: records.map((record) => ({
        exerciseId: record.exerciseId,
        exerciseName: record.exerciseName,
        weightKg: record.weight,
        reps: record.reps,
        estimated1rmKg: record.estimated1rm,
        achievedAt: iso(record.achievedAt),
        sessionId: record.sessionId,
      })),
      trainingEvents: events.map((event) => ({
        type: event.type,
        occurredAt: iso(event.occurredAt),
        sessionId: event.sessionId,
        schemaVersion: event.schemaVersion,
        payload: event.payload,
      })),
      goals: goals.map((goal) => ({
        type: goal.type,
        direction: goal.direction,
        targetValue: goal.targetValue,
        exerciseId: goal.exerciseId,
        createdAt: iso(goal.createdAt),
      })),
      bodyMeasurements: bodyMeasurements.map((entry) => ({
        date: rowDate(entry.date),
        ...entryValues(entry),
        createdAt: iso(entry.createdAt),
        updatedAt: iso(entry.updatedAt),
      })),
      trainingLocations: locations.map((location) => ({
        name: location.name,
        isDefault: location.isDefault,
        barWeightKg: location.barWeightKg,
        availablePlatePairs: location.availablePlatePairs,
        equipment: location.equipment,
      })),
      scheduleOverrides: overrides.map((override) => ({
        routineId: override.routineId,
        date: override.date,
        kind: override.kind,
        toDate: override.toDate,
      })),
      entitlementGrants: entitlementGrants.map((grant) => ({
        planId: grant.planId,
        source: grant.source,
        startsAt: iso(grant.startsAt),
        expiresAt: grant.expiresAt ? iso(grant.expiresAt) : null,
        revokedAt: grant.revokedAt ? iso(grant.revokedAt) : null,
        note: grant.note,
        createdAt: iso(grant.createdAt),
      })),
      aiUsageRecords: aiUsageRecords.map((record) => ({
        feature: record.feature,
        status: record.status,
        model: record.model,
        inputTokens: record.inputTokens,
        outputTokens: record.outputTokens,
        createdAt: iso(record.createdAt),
      })),
      subscriptions: subscriptions.map((subscription) => ({
        planId: subscription.planId,
        status: subscription.status,
        provider: subscription.provider,
        externalId: subscription.externalId,
        currentPeriodEnd: subscription.currentPeriodEnd
          ? iso(subscription.currentPeriodEnd)
          : null,
        createdAt: iso(subscription.createdAt),
      })),
      // BILL-03: never the provider's page or id, which are its to keep.
      checkoutAttempts: checkoutAttempts.map((attempt) => ({
        planId: attempt.planId,
        status: attempt.status,
        provider: attempt.provider,
        createdAt: iso(attempt.createdAt),
        completedAt: attempt.completedAt ? iso(attempt.completedAt) : null,
      })),
      goalSuggestionDismissals: goalSuggestionDismissals.map((row) => ({
        key: row.key,
        targetValue: row.targetValue,
        dismissedAt: iso(row.dismissedAt),
      })),
      recentSearches: recentSearches.flatMap((row) => {
        const target =
          row.kind === "MEMBER"
            ? recentMembers.get(row.targetId)
            : row.targetId;
        return target
          ? [{ kind: row.kind, target, openedAt: iso(row.openedAt) }]
          : [];
      }),
      exercises: {
        starred: stars.map((star) => ({
          exerciseId: star.exercise.id,
          name: star.exercise.name,
          starredAt: iso(star.createdAt),
        })),
        custom: customExercises.map((exercise) => ({
          ...exercise,
          archivedAt: exercise.archivedAt ? iso(exercise.archivedAt) : null,
          createdAt: iso(exercise.createdAt),
        })),
      },
      social: {
        following: following.map((row) => ({
          ...member(row.following),
          since: iso(row.createdAt),
        })),
        followers: followers.map((row) => ({
          ...member(row.follower),
          since: iso(row.createdAt),
        })),
        blocked: blocked.map((row) => ({
          ...member(row.blocked),
          since: iso(row.createdAt),
        })),
        trainingPartners: partnerships.map((row) => {
          const requestedByMe = row.requesterId === userId;
          return {
            member: member(requestedByMe ? row.recipient : row.requester),
            status: row.status,
            requestedByMe,
            since: iso(row.acceptedAt ?? row.createdAt),
          };
        }),
        commentsWritten: comments.map((comment) => ({
          onActivityOf: member(comment.author),
          entryKey: comment.entryKey,
          body: comment.body,
          createdAt: iso(comment.createdAt),
        })),
        reactionsGiven: reactions.map((reaction) => ({
          onActivityOf: member(reaction.author),
          entryKey: reaction.entryKey,
          reaction: reaction.reaction,
          createdAt: iso(reaction.createdAt),
        })),
        // MSG-07: a routine sent without a note is still the member's message.
        messagesSent: messagesSent.map((message) => ({
          to: message.conversation.participants[0]
            ? member(message.conversation.participants[0].user)
            : null,
          conversationId: message.conversationId,
          body: message.body ?? "",
          ...(message.attachmentKind === "ROUTINE" && message.attachmentId
            ? { routineId: message.attachmentId }
            : {}),
          // MSG-10: a workout it shared, by id.
          ...(message.attachmentKind === "WORKOUT" && message.attachmentId
            ? { sessionId: message.attachmentId }
            : {}),
          // MSG-11: a record it shared, by its event.
          ...(message.attachmentKind === "RECORD" && message.attachmentId
            ? { recordEventId: message.attachmentId }
            : {}),
          // MSG-12: a milestone it shared, by its id.
          ...(message.attachmentKind === "ACHIEVEMENT" && message.attachmentId
            ? { achievementId: message.attachmentId }
            : {}),
          // MSG-13: a comeback it shared, by its id.
          ...(message.attachmentKind === "COMEBACK" && message.attachmentId
            ? { comebackId: message.attachmentId }
            : {}),
          // MSG-14: a month of training it shared, by its id.
          ...(message.attachmentKind === "PROGRESS" && message.attachmentId
            ? { progressId: message.attachmentId }
            : {}),
          createdAt: iso(message.createdAt),
        })),
        reportsFiled: reports.map((report) => ({
          subjectKind: report.subjectKind,
          reason: report.reason,
          details: report.details,
          status: report.status,
          createdAt: iso(report.createdAt),
        })),
      },
      omitted: [...serverCopy(user.locale).exportOmitted],
    };
  }
}
