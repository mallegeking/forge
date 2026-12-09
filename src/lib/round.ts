import { cache } from "react";
import { db } from "@/db";
import {
  programs,
  programDays,
  programDayExercises,
  exercises,
  workoutSessions,
  setLogs,
  type ExerciseType,
  type ProgramDay,
} from "@/db/schema";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  type SQL,
} from "drizzle-orm";
import { getSetting, setSetting } from "@/lib/settings-store";
import {
  daysBetween,
  doneDayIds as doneDayIdsOf,
  isDeloadFor,
  isRestDay,
  isRoundComplete,
  isSessionDone,
  isoWeekday,
  parseRestWeekdays,
  resolveRound,
  type ResolvedRound,
  type RoundSession,
} from "@/lib/rotation";
import {
  CATCHUP_DAY_ID,
  catchUpSizeOf,
  catchUpStatus,
  isCatchUpSettled,
  leftovers,
  muscleTally,
  roundProgress,
  suggestCatchUp,
  type CatchUpPick,
  type CatchUpStatus,
  type ExerciseInfo,
  type PlanListing,
  type RoundProgress,
  type RoundWork,
} from "@/lib/catchup";
import { parseMuscle, parseSecondaryMuscles } from "@/lib/muscles";
import { FREESTYLE_PROGRAM_ID } from "@/lib/freestyle";

// Round state from the database: reads the stored round settings, the active
// plan's days and the sessions stamped with the current round, and feeds them
// to the pure rules in rotation.ts. Deliberately imports nothing from
// queries.ts or mutations.ts, so both can build on it without a cycle.

export const ROUND_KEYS = {
  current: "currentRound", // identity counter, only ever increases
  base: "roundBase", // display round = current - base
  postponed: "deloadPostponedRound",
  restWeekdays: "restWeekdays", // "7", "6,7", "" ...
  catchUpSkipped: "catchUpSkippedRound", // the identity round the athlete skipped catch-up in
} as const;

export type CatchUpPickView = CatchUpPick & { name: string; type: ExerciseType };
export type LeftoverView = PlanListing & { name: string; type: ExerciseType };

export type RoundState = {
  round: number;
  /** The round persisted in settings; `round` is one more once it is complete. */
  storedRound: number;
  displayRound: number;
  /** The active plan's days in order; [] without an active plan. */
  days: ProgramDay[];
  doneDayIds: Set<string>;
  nextDay: ProgramDay | null;
  isDeload: boolean;
  deloadStarted: boolean;
  /** Today is a rest weekday. */
  isRestDay: boolean;
  /** A plan (non-freestyle) session started today is finished with at least one set. */
  trainedToday: boolean;
  /** Day name of the latest such session today; null when trainedToday is false. */
  trainedTodayDayName: string | null;
  /** The session behind trainedToday is a catch-up session. */
  trainedTodayIsCatchUp: boolean;
  /** Every plan day of the reported round is done; it waits on catch-up. */
  allDaysDone: boolean;
  catchUp: {
    /** For the round the state reports. */
    status: CatchUpStatus;
    /** The suggestion now; [] unless status is "open" or "next". */
    picks: CatchUpPickView[];
    size: number;
    /**
     * An unfinished catch-up session started today in the stored round;
     * null once the round state advanced past it.
     */
    openSessionId: string | null;
  };
  /** Null when nextDay was never trained. */
  nextDayLastTrainedDaysAgo: number | null;
};

/**
 * Where the athlete stands in the rotation. Read-only. Memoised per request
 * (React `cache`), so a page and the queries it calls read it once; mutations
 * use ensureRoundCurrent, which always reads afresh.
 */
export const getRoundState = cache(
  async (now?: Date): Promise<RoundState> => {
    const { state } = await loadRound(now ?? new Date());
    return state;
  }
);

/**
 * Like getRoundState, but when the stored round is complete it persists the
 * move to the next round, so a session created now is stamped with it.
 */
export async function ensureRoundCurrent(now = new Date()): Promise<RoundState> {
  const { state, resolved } = await loadRound(now);
  if (resolved.advanced) {
    await setSetting(ROUND_KEYS.current, String(resolved.round));
  }
  return state;
}

/**
 * Close the current round early and start the next one. No-op when nothing is
 * done in the current round yet (that would only skip an empty round).
 */
export async function startNewRound(): Promise<void> {
  const state = await ensureRoundCurrent();
  if (state.doneDayIds.size === 0) return;
  await setSetting(ROUND_KEYS.current, String(state.round + 1));
}

/**
 * What is left over in the stored round on the active plan: listings of the
 * round's done days that no session of the round paid, in plan order.
 * Catch-up sessions never pay: their list is frozen when they start.
 */
export async function getRoundLeftovers(): Promise<LeftoverView[]> {
  const { stored } = await loadRound(new Date());
  return stored.leftovers;
}

/**
 * Progress of the stored round, as it stood before any advance: when the
 * round is complete it reads fully done, with the plan's first day next.
 */
export async function getStoredRoundProgress(
  now = new Date()
): Promise<RoundProgress> {
  const { state, resolved, stored } = await loadRound(now);
  return roundProgress({
    days: state.days,
    doneDayIds: stored.doneDayIds,
    complete: resolved.advanced,
    catchUp: stored.status,
  });
}

/** The stored round's own done days and catch-up, before any advance. */
type StoredRound = {
  doneDayIds: Set<string>;
  status: CatchUpStatus;
  leftovers: LeftoverView[];
};

async function loadRound(
  now: Date
): Promise<{ state: RoundState; resolved: ResolvedRound; stored: StoredRound }> {
  const [storedRound, baseRaw, postponedRound, skippedRound, restDay] =
    await Promise.all([
      getStoredRound(),
      getSetting(ROUND_KEYS.base),
      getSetting(ROUND_KEYS.postponed),
      getSetting(ROUND_KEYS.catchUpSkipped),
      isRestDayAt(now),
    ]);
  const base = parseIntSetting(baseRaw, 0);

  const [plan, sessions, trainedTodaySession, work, openInStoredRound] =
    await Promise.all([
      getActivePlan(),
      getRoundSessions(storedRound),
      completedPlanSessionToday(now),
      getRoundWork(storedRound),
      openCatchUpSessionToday(now, storedRound),
    ]);
  const { days } = plan;
  const listings = plan.program ? await getPlanListings(plan.program.id) : [];
  const exerciseInfo = await getExerciseInfo([
    ...listings.map((l) => l.exerciseId),
    ...work.map((w) => w.exerciseId),
  ]);

  // The stored round's catch-up, worked out before resolving the round: it
  // decides whether the round may move on.
  const storedDone = doneDayIdsOf(days, sessions, now);
  const storedLeftovers = leftovers({ listings, doneDayIds: storedDone, work });
  const size = catchUpSizeOf(plan.program?.catchUpSize ?? null);
  const suggestion = suggestCatchUp({
    leftovers: storedLeftovers,
    tally: muscleTally({ listings, work, exercises: exerciseInfo }),
    exercises: exerciseInfo,
    size,
  });
  const enabled = plan.program?.catchUpEnabled !== false;
  const storedStatus = catchUpStatus({
    enabled,
    isDeload: isDeloadFor(storedRound, base, postponedRound),
    dayCount: days.length,
    allDaysDone: isRoundComplete(days, storedDone),
    sessionDone: sessions.some(
      (s) => s.dayId === CATCHUP_DAY_ID && isSessionDone(s, now)
    ),
    skipped: skippedRound === String(storedRound),
    suggestionCount: suggestion.length,
  });

  const resolved = resolveRound({
    storedRound,
    base,
    days,
    sessions,
    postponedRound,
    now,
    catchUpSettled: isCatchUpSettled(storedStatus),
  });

  // Once the round advanced the state describes the new round, where nothing
  // is done yet: catch-up is off or open, with nothing to suggest.
  const status = resolved.advanced
    ? catchUpStatus({
        enabled,
        isDeload: resolved.isDeload,
        dayCount: days.length,
        allDaysDone: false,
        sessionDone: false,
        skipped: false,
        suggestionCount: 0,
      })
    : storedStatus;
  const describe = (exerciseId: string) => {
    const info = exerciseInfo.get(exerciseId);
    return { name: info?.name ?? "", type: info?.type ?? "isolation" };
  };
  // A catch-up session belongs to the round it was started in: once the
  // state describes the next round (after a skip, before it is persisted),
  // it is no longer open for resuming.
  const openSessionId = resolved.advanced ? null : openInStoredRound;
  const picks: CatchUpPickView[] =
    !resolved.advanced && (status === "open" || status === "next")
      ? suggestion.map((p) => ({ ...p, ...describe(p.exerciseId) }))
      : [];

  const nextDay = resolved.nextDay
    ? days.find((d) => d.id === resolved.nextDay!.id) ?? null
    : null;
  const lastTrained = nextDay ? await lastDoneAt(nextDay.id, now) : null;

  const state: RoundState = {
    round: resolved.round,
    storedRound,
    displayRound: resolved.displayRound,
    days,
    doneDayIds: resolved.doneDayIds,
    nextDay,
    isDeload: resolved.isDeload,
    deloadStarted: resolved.deloadStarted,
    isRestDay: restDay,
    trainedToday: trainedTodaySession !== null,
    trainedTodayDayName: trainedTodaySession?.dayName ?? null,
    trainedTodayIsCatchUp: trainedTodaySession?.isCatchUp ?? false,
    allDaysDone: resolved.allDaysDone,
    catchUp: { status, picks, size, openSessionId },
    nextDayLastTrainedDaysAgo: lastTrained ? daysBetween(lastTrained, now) : null,
  };
  const stored: StoredRound = {
    doneDayIds: storedDone,
    status: storedStatus,
    leftovers: storedLeftovers.map((l) => ({ ...l, ...describe(l.exerciseId) })),
  };
  return { state, resolved, stored };
}

/**
 * The round persisted in settings, the one reader for it. Unset, unparseable
 * or below 1 reads as 1.
 */
export async function getStoredRound(): Promise<number> {
  const n = parseIntSetting(await getSetting(ROUND_KEYS.current), 1);
  return n >= 1 ? n : 1;
}

/** `now` falls on one of the athlete's rest weekdays. */
export async function isRestDayAt(now: Date): Promise<boolean> {
  const rest = parseRestWeekdays(await getSetting(ROUND_KEYS.restWeekdays));
  return isRestDay(isoWeekday(now), rest);
}

/** Missing or unparseable values fall back to the default. */
export function parseIntSetting(value: string | null, fallback: number): number {
  const n = Number(value);
  return value !== null && value.trim() !== "" && Number.isInteger(n)
    ? n
    : fallback;
}

/**
 * The active plan (same conditions as getActiveProgram) with its catch-up
 * settings, and its days in order; no program and [] without an active plan.
 */
async function getActivePlan(): Promise<{
  program: {
    id: string;
    catchUpEnabled: boolean | null;
    catchUpSize: number | null;
  } | null;
  days: ProgramDay[];
}> {
  const [program] = await db
    .select({
      id: programs.id,
      catchUpEnabled: programs.catchUpEnabled,
      catchUpSize: programs.catchUpSize,
    })
    .from(programs)
    .where(eq(programs.isActive, true))
    .orderBy(desc(programs.createdAt));
  if (!program) return { program: null, days: [] };
  const days = await db
    .select()
    .from(programDays)
    .where(eq(programDays.programId, program.id))
    .orderBy(asc(programDays.orderIndex));
  return { program, days };
}

/** Every prescription of a plan, as catch-up listings. */
async function getPlanListings(programId: string): Promise<PlanListing[]> {
  const rows = await db
    .select({
      dayId: programDayExercises.dayId,
      dayOrder: programDays.orderIndex,
      exerciseId: programDayExercises.exerciseId,
      orderIndex: programDayExercises.orderIndex,
      targetSets: programDayExercises.targetSets,
      repMin: programDayExercises.repMin,
      repMax: programDayExercises.repMax,
      isExtra: programDayExercises.isExtra,
    })
    .from(programDayExercises)
    .innerJoin(programDays, eq(programDayExercises.dayId, programDays.id))
    .where(eq(programDays.programId, programId));
  return rows.map((r) => ({ ...r, isExtra: r.isExtra === true }));
}

/**
 * Sets logged in the round: one row per session and exercise, any plan, any
 * day (Freestyle and catch-up included).
 */
async function getRoundWork(round: number): Promise<RoundWork[]> {
  return db
    .select({
      sessionId: setLogs.sessionId,
      dayId: workoutSessions.dayId,
      exerciseId: setLogs.exerciseId,
      sets: count(setLogs.id),
    })
    .from(setLogs)
    .innerJoin(workoutSessions, eq(setLogs.sessionId, workoutSessions.id))
    .where(eq(workoutSessions.roundNumber, round))
    .groupBy(setLogs.sessionId, setLogs.exerciseId);
}

/** Type, muscle tags and name of the given exercises. */
async function getExerciseInfo(
  ids: string[]
): Promise<Map<string, ExerciseInfo & { name: string }>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await db
    .select({
      id: exercises.id,
      name: exercises.name,
      type: exercises.type,
      primaryMuscle: exercises.primaryMuscle,
      secondaryMuscles: exercises.secondaryMuscles,
    })
    .from(exercises)
    .where(inArray(exercises.id, unique));
  return new Map(
    rows.map((e) => [
      e.id,
      {
        name: e.name,
        type: e.type,
        primaryMuscle: parseMuscle(e.primaryMuscle),
        secondaryMuscles: parseSecondaryMuscles(e.secondaryMuscles),
      },
    ])
  );
}

/**
 * Id of the latest unfinished catch-up session started today in `round`, if
 * any. A catch-up session is resumable only in its own round. Reported as
 * RoundState.catchUp.openSessionId, which home and startCatchUpSession share.
 */
async function openCatchUpSessionToday(
  now: Date,
  round: number
): Promise<string | null> {
  const [start, end] = todayBounds(now);
  const [row] = await db
    .select({ id: workoutSessions.id })
    .from(workoutSessions)
    .where(
      and(
        eq(workoutSessions.dayId, CATCHUP_DAY_ID),
        eq(workoutSessions.roundNumber, round),
        isNull(workoutSessions.completedAt),
        gte(workoutSessions.performedAt, start),
        lt(workoutSessions.performedAt, end)
      )
    )
    .orderBy(desc(workoutSessions.performedAt))
    .limit(1);
  return row?.id ?? null;
}

/** Every session stamped with `round`, any plan, with its logged set count. */
async function getRoundSessions(round: number): Promise<RoundSession[]> {
  return selectSessionsWithSetCounts(eq(workoutSessions.roundNumber, round));
}

/**
 * When `dayId` was last done (completed, or a past day with sets logged),
 * across all rounds including sessions from before the cutover.
 */
async function lastDoneAt(dayId: string, now: Date): Promise<Date | null> {
  const sessions = await selectSessionsWithSetCounts(
    eq(workoutSessions.dayId, dayId)
  );
  let latest: Date | null = null;
  for (const s of sessions) {
    if (isSessionDone(s, now) && (!latest || s.performedAt > latest)) {
      latest = s.performedAt;
    }
  }
  return latest;
}

async function selectSessionsWithSetCounts(
  where: SQL
): Promise<RoundSession[]> {
  // count(set_logs.id), not count(*): an empty session must count 0 sets.
  return db
    .select({
      dayId: workoutSessions.dayId,
      performedAt: workoutSessions.performedAt,
      completedAt: workoutSessions.completedAt,
      setCount: count(setLogs.id),
      isDeload: workoutSessions.isDeload,
    })
    .from(workoutSessions)
    .leftJoin(setLogs, eq(setLogs.sessionId, workoutSessions.id))
    .where(where)
    .groupBy(workoutSessions.id);
}

/**
 * The latest plan (non-freestyle) session started today that is done —
 * finished with at least one set (isSessionDone) — with its day name and
 * whether it is a catch-up session, or null when there is none. A session
 * finished with no sets is skipped, not just the latest.
 */
async function completedPlanSessionToday(
  now: Date
): Promise<{ dayName: string; isCatchUp: boolean } | null> {
  const [startOfToday, startOfTomorrow] = todayBounds(now);
  const sessions = await selectSessionsWithSetCounts(
    and(
      ne(workoutSessions.programId, FREESTYLE_PROGRAM_ID),
      isNotNull(workoutSessions.completedAt),
      gte(workoutSessions.performedAt, startOfToday),
      lt(workoutSessions.performedAt, startOfTomorrow)
    )!
  );
  const latest = sessions
    .filter((s) => isSessionDone(s, now))
    .sort((a, b) => b.performedAt.getTime() - a.performedAt.getTime())[0];
  if (!latest) return null;
  const [day] = await db
    .select({ name: programDays.name })
    .from(programDays)
    .where(eq(programDays.id, latest.dayId));
  if (!day) return null;
  return { dayName: day.name, isCatchUp: latest.dayId === CATCHUP_DAY_ID };
}

/** Local midnight of `now`'s day and of the next. */
export function todayBounds(now: Date): [Date, Date] {
  return [
    new Date(now.getFullYear(), now.getMonth(), now.getDate()),
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1),
  ];
}
