import { cache } from "react";
import { db } from "@/db";
import {
  programs,
  programDays,
  workoutSessions,
  setLogs,
  type ProgramDay,
} from "@/db/schema";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  isNotNull,
  lt,
  ne,
  type SQL,
} from "drizzle-orm";
import { getSetting, setSetting } from "@/lib/settings-store";
import {
  daysBetween,
  isRestDay,
  isSessionDone,
  isoWeekday,
  parseRestWeekdays,
  resolveRound,
  type ResolvedRound,
  type RoundSession,
} from "@/lib/rotation";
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
} as const;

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

async function loadRound(
  now: Date
): Promise<{ state: RoundState; resolved: ResolvedRound }> {
  const [storedRound, baseRaw, postponedRound, restDay] = await Promise.all([
    getStoredRound(),
    getSetting(ROUND_KEYS.base),
    getSetting(ROUND_KEYS.postponed),
    isRestDayAt(now),
  ]);
  const base = parseIntSetting(baseRaw, 0);

  const [days, sessions, trainedTodayDayName] = await Promise.all([
    getActivePlanDays(),
    getRoundSessions(storedRound),
    completedPlanDayNameToday(now),
  ]);

  const resolved = resolveRound({
    storedRound,
    base,
    days,
    sessions,
    postponedRound,
    now,
  });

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
    trainedToday: trainedTodayDayName !== null,
    trainedTodayDayName,
    nextDayLastTrainedDaysAgo: lastTrained ? daysBetween(lastTrained, now) : null,
  };
  return { state, resolved };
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

/** Days of the active plan in order (same conditions as getActiveProgram/getProgramDays). */
async function getActivePlanDays(): Promise<ProgramDay[]> {
  const [program] = await db
    .select({ id: programs.id })
    .from(programs)
    .where(eq(programs.isActive, true))
    .orderBy(desc(programs.createdAt));
  if (!program) return [];
  return db
    .select()
    .from(programDays)
    .where(eq(programDays.programId, program.id))
    .orderBy(asc(programDays.orderIndex));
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
 * Day name of the latest plan (non-freestyle) session started today that is
 * done — finished with at least one set (isSessionDone) — or null when there
 * is none. A session finished with no sets is skipped, not just the latest.
 */
async function completedPlanDayNameToday(now: Date): Promise<string | null> {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfTomorrow = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1
  );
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
  return day?.name ?? null;
}
