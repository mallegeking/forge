import { db } from "@/db";
import {
  programs,
  programDays,
  exercises,
  programDayExercises,
  workoutSessions,
  setLogs,
  sessionExerciseNotes,
  sessionTips,
  catchUpEntries,
  bodyweightLogs,
  progressPhotos,
  type ExerciseType,
} from "@/db/schema";
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  lt,
  ne,
} from "drizzle-orm";
import {
  readinessToIncrease,
  summarizeExerciseSession,
} from "@/lib/progression";
import type { RepRange, Readiness } from "@/lib/progression";
import { getSetting } from "@/lib/settings-store";
import type {
  CoachingSnapshot,
  ExerciseSnapshot,
  SnapshotSession,
} from "@/lib/coach";
import type { StatsRow } from "@/lib/stats";
import {
  FREESTYLE_PROGRAM_ID,
  FREESTYLE_RX,
  isFreestyleProgram,
} from "@/lib/freestyle";

import { displayRoundOf, isoWeekday } from "@/lib/rotation";
import { getRoundState, parseIntSetting, ROUND_KEYS } from "@/lib/round";
import { CATCHUP_DAY_ID } from "@/lib/catchup";
import { parseMuscle, type Muscle } from "@/lib/muscles";

export async function getActiveProgram() {
  const [program] = await db
    .select()
    .from(programs)
    .where(eq(programs.isActive, true))
    .orderBy(desc(programs.createdAt));
  return program ?? null;
}

export async function getProgramDays(programId: string) {
  return db
    .select()
    .from(programDays)
    .where(eq(programDays.programId, programId))
    .orderBy(asc(programDays.orderIndex));
}

/** Map of dayId -> number of prescribed exercises, for the home overview. */
export async function getProgramDayCounts(
  programId: string
): Promise<Map<string, number>> {
  const rows = await db
    .select({ dayId: programDayExercises.dayId, c: count() })
    .from(programDayExercises)
    .innerJoin(programDays, eq(programDayExercises.dayId, programDays.id))
    .where(eq(programDays.programId, programId))
    .groupBy(programDayExercises.dayId);
  return new Map(rows.map((r) => [r.dayId, Number(r.c)]));
}

export type DayExercise = {
  prescriptionId: string;
  exerciseId: string;
  name: string;
  type: ExerciseType;
  injuryNote: string | null;
  defaultRestSeconds: number;
  /** Weighted-bodyweight lift — logged weights are ADDED load ("+7.5 kg"). */
  isBodyweightPlus: boolean;
  orderIndex: number;
  targetSets: number;
  repMin: number;
  repMax: number;
  /** Can be skipped without owing it; a must otherwise. */
  isExtra: boolean;
};

export async function getDayExercises(dayId: string): Promise<DayExercise[]> {
  const rows = await db
    .select({
      prescriptionId: programDayExercises.id,
      exerciseId: exercises.id,
      name: exercises.name,
      type: exercises.type,
      injuryNote: exercises.injuryNote,
      defaultRestSeconds: exercises.defaultRestSeconds,
      isBodyweightPlus: exercises.isBodyweightPlus,
      orderIndex: programDayExercises.orderIndex,
      targetSets: programDayExercises.targetSets,
      repMin: programDayExercises.repMin,
      repMax: programDayExercises.repMax,
      isExtra: programDayExercises.isExtra,
    })
    .from(programDayExercises)
    .innerJoin(exercises, eq(programDayExercises.exerciseId, exercises.id))
    .where(eq(programDayExercises.dayId, dayId))
    .orderBy(asc(programDayExercises.orderIndex));
  return rows.map((r) => ({ ...r, isExtra: r.isExtra === true }));
}

/**
 * A catch-up session's frozen exercise list, in order, with each entry's
 * prescription and why it was picked.
 */
async function getCatchUpExercises(
  sessionId: string
): Promise<(DayExercise & { catchUpReason: CatchUpReason | null })[]> {
  const rows = await db
    .select({
      entryId: catchUpEntries.id,
      exerciseId: exercises.id,
      name: exercises.name,
      type: exercises.type,
      injuryNote: exercises.injuryNote,
      defaultRestSeconds: exercises.defaultRestSeconds,
      isBodyweightPlus: exercises.isBodyweightPlus,
      orderIndex: catchUpEntries.orderIndex,
      targetSets: catchUpEntries.targetSets,
      repMin: catchUpEntries.repMin,
      repMax: catchUpEntries.repMax,
      isMust: catchUpEntries.isMust,
      reasonMuscle: catchUpEntries.reasonMuscle,
      reasonDone: catchUpEntries.reasonDone,
      reasonPlanned: catchUpEntries.reasonPlanned,
    })
    .from(catchUpEntries)
    .innerJoin(exercises, eq(catchUpEntries.exerciseId, exercises.id))
    .where(eq(catchUpEntries.sessionId, sessionId))
    .orderBy(asc(catchUpEntries.orderIndex));
  return rows.map(
    ({ entryId, isMust, reasonMuscle, reasonDone, reasonPlanned, ...rest }) => {
      const muscle = parseMuscle(reasonMuscle);
      return {
        ...rest,
        prescriptionId: `catchup:${entryId}`,
        isExtra: !isMust,
        catchUpReason: muscle
          ? { muscle, done: reasonDone ?? 0, planned: reasonPlanned ?? 0 }
          : null,
      };
    }
  );
}

export type LoggedSetRow = {
  id: string;
  setNumber: number;
  weightKg: number;
  reps: number;
};

/**
 * The sets from the most recent OTHER session that included this exercise —
 * i.e. "what you did last time", shown when you open the exercise.
 *
 * Deload sessions are excluded: "last time" seeds the steppers and the coach's
 * target, and comparing against a ~60% deload session would drag every lift's
 * target down for the whole week after a deload.
 */
export async function getLastSessionSetsForExercise(
  exerciseId: string,
  currentSessionId: string
): Promise<{ performedAt: Date; sets: LoggedSetRow[] } | null> {
  const recent = await getRecentPriorSessionsForExercise(
    exerciseId,
    currentSessionId,
    1
  );
  return recent[0] ?? null;
}

/**
 * The last `limit` non-deload prior sessions of an exercise (most-recent
 * first), each with its sets. Two sessions are enough for the consolidation
 * rule: readiness compares the latest session's top weight with the one before.
 */
export async function getRecentPriorSessionsForExercise(
  exerciseId: string,
  currentSessionId: string,
  limit: number
): Promise<{ performedAt: Date; sets: LoggedSetRow[] }[]> {
  const rows = await db
    .select({
      id: setLogs.id,
      setNumber: setLogs.setNumber,
      weightKg: setLogs.weightKg,
      reps: setLogs.reps,
      sessionId: setLogs.sessionId,
      performedAt: workoutSessions.performedAt,
    })
    .from(setLogs)
    .innerJoin(workoutSessions, eq(setLogs.sessionId, workoutSessions.id))
    .where(
      and(
        eq(setLogs.exerciseId, exerciseId),
        ne(setLogs.sessionId, currentSessionId),
        eq(workoutSessions.isDeload, false)
      )
    )
    .orderBy(desc(workoutSessions.performedAt), asc(setLogs.setNumber));

  const sessions: { performedAt: Date; sets: LoggedSetRow[] }[] = [];
  const byId = new Map<string, { performedAt: Date; sets: LoggedSetRow[] }>();
  for (const r of rows) {
    let s = byId.get(r.sessionId);
    if (!s) {
      if (sessions.length >= limit) break; // rows are session-ordered
      s = { performedAt: r.performedAt, sets: [] };
      byId.set(r.sessionId, s);
      sessions.push(s);
    }
    s.sets.push({
      id: r.id,
      setNumber: r.setNumber,
      weightKg: r.weightKg,
      reps: r.reps,
    });
  }
  return sessions;
}

/** Why a catch-up entry was picked: its muscle's done / planned credit then. */
type CatchUpReason = { muscle: Muscle; done: number; planned: number };

export type SessionExerciseView = DayExercise & {
  loggedSets: LoggedSetRow[];
  note: string | null;
  lastSession: { performedAt: Date; sets: LoggedSetRow[] } | null;
  /** Consolidation-aware pre-session readiness (over prior sessions only). */
  readiness: Readiness;
  /** Pre-generated AI tip for this exercise, if already stored. */
  tip: string | null;
  /** Catch-up sessions only: why the entry was picked; null otherwise. */
  catchUpReason: CatchUpReason | null;
};

export type SessionView = {
  session: {
    id: string;
    dayId: string;
    programId: string;
    performedAt: Date;
    completedAt: Date | null;
    /** Identity round the session belongs to; null before rounds existed. */
    roundNumber: number | null;
    /** What the athlete sees; null when the session has no round or it is < 1. */
    displayRound: number | null;
    isDeload: boolean;
    /** Off-plan session: exercises are chosen as you go, none prescribed. */
    isFreestyle: boolean;
    /** The round's catch-up session: its exercises are its frozen entries. */
    isCatchUp: boolean;
  };
  dayName: string;
  programName: string;
  exercises: SessionExerciseView[];
};

export async function getSessionView(sessionId: string): Promise<SessionView | null> {
  const [session] = await db
    .select({
      id: workoutSessions.id,
      dayId: workoutSessions.dayId,
      programId: workoutSessions.programId,
      performedAt: workoutSessions.performedAt,
      completedAt: workoutSessions.completedAt,
      roundNumber: workoutSessions.roundNumber,
      isDeload: workoutSessions.isDeload,
      dayName: programDays.name,
      programName: programs.name,
    })
    .from(workoutSessions)
    .innerJoin(programDays, eq(workoutSessions.dayId, programDays.id))
    .innerJoin(programs, eq(workoutSessions.programId, programs.id))
    .where(eq(workoutSessions.id, sessionId));

  if (!session) return null;
  const isCatchUp = session.dayId === CATCHUP_DAY_ID;

  const [prescriptions, logs, notes, tips, baseRaw] = await Promise.all([
    isCatchUp
      ? getCatchUpExercises(sessionId)
      : getDayExercises(session.dayId).then((rows) =>
          rows.map((rx) => ({ ...rx, catchUpReason: null }))
        ),
    db
      .select()
      .from(setLogs)
      .where(eq(setLogs.sessionId, sessionId))
      .orderBy(asc(setLogs.setNumber)),
    db
      .select()
      .from(sessionExerciseNotes)
      .where(eq(sessionExerciseNotes.sessionId, sessionId)),
    db
      .select()
      .from(sessionTips)
      .where(eq(sessionTips.sessionId, sessionId)),
    getSetting(ROUND_KEYS.base),
  ]);

  // Exercises logged in this session that the day doesn't prescribe. That's
  // every exercise in a freestyle session (its reserved day is empty by
  // design), and also covers a lift whose prescription was removed or swapped
  // mid-session — previously those logged sets vanished from the view.
  const prescribed = new Set(prescriptions.map((p) => p.exerciseId));
  const extraIds = [...new Set(logs.map((l) => l.exerciseId))].filter(
    (id) => !prescribed.has(id)
  );
  const extras: (DayExercise & { catchUpReason: null })[] = [];
  if (extraIds.length > 0) {
    const rows = await db
      .select()
      .from(exercises)
      .where(inArray(exercises.id, extraIds));
    // Keep the order the athlete actually trained them in.
    const firstLoggedAt = new Map(
      extraIds.map((id) => [id, logs.findIndex((l) => l.exerciseId === id)])
    );
    extras.push(
      ...rows
        .map((e) => ({
          // Synthetic id: there is no prescription row behind these. It's only
          // used as a React key — prescription edits aren't offered off-plan.
          prescriptionId: `unprescribed:${e.id}`,
          exerciseId: e.id,
          name: e.name,
          type: e.type,
          injuryNote: e.injuryNote,
          defaultRestSeconds: e.defaultRestSeconds,
          isBodyweightPlus: e.isBodyweightPlus,
          orderIndex: prescriptions.length + (firstLoggedAt.get(e.id) ?? 0),
          ...FREESTYLE_RX,
          isExtra: false,
          catchUpReason: null,
        }))
        .sort((a, b) => a.orderIndex - b.orderIndex)
    );
  }

  const exerciseViews = await Promise.all(
    [...prescriptions, ...extras].map(async (rx): Promise<SessionExerciseView> => {
      const loggedSets = logs
        .filter((l) => l.exerciseId === rx.exerciseId)
        .map(({ id, setNumber, weightKg, reps }) => ({
          id,
          setNumber,
          weightKg,
          reps,
        }));
      const noteRow = notes.find((n) => n.exerciseId === rx.exerciseId);
      // Two prior sessions: the latest drives the UI's "last time" panel, and
      // the one before it supplies the weight tenure for the consolidation rule.
      const prior = await getRecentPriorSessionsForExercise(
        rx.exerciseId,
        sessionId,
        2
      );
      const lastSession = prior[0] ?? null;
      const range = {
        targetSets: rx.targetSets,
        repMin: rx.repMin,
        repMax: rx.repMax,
      };
      const readiness = readinessToIncrease(
        prior.map((s) => summarizeExerciseSession(s.sets, range))
      );
      const tipRow = tips.find((t) => t.exerciseId === rx.exerciseId);
      return {
        ...rx,
        loggedSets,
        note: noteRow?.note ?? null,
        lastSession,
        readiness,
        tip: tipRow?.tip ?? null,
      };
    })
  );

  return {
    session: {
      id: session.id,
      dayId: session.dayId,
      programId: session.programId,
      performedAt: session.performedAt,
      completedAt: session.completedAt,
      roundNumber: session.roundNumber,
      displayRound: displayRoundOf(
        session.roundNumber,
        parseIntSetting(baseRaw, 0)
      ),
      isDeload: session.isDeload,
      isFreestyle: isFreestyleProgram(session.programId),
      isCatchUp,
    },
    dayName: session.dayName,
    programName: session.programName,
    exercises: exerciseViews,
  };
}

/**
 * Round progress as the session receipt shows it: days done (catch-up
 * counting as one more step while it is part of the round) and what is next.
 */
export type RoundProgressView = {
  done: number;
  total: number;
  next: { kind: "day"; name: string } | { kind: "catchUp" } | null;
};

/** A stored pre-generated tip for one exercise of a session, if any. */
export async function getSessionTip(
  sessionId: string,
  exerciseId: string
): Promise<string | null> {
  const [row] = await db
    .select({ tip: sessionTips.tip })
    .from(sessionTips)
    .where(
      and(
        eq(sessionTips.sessionId, sessionId),
        eq(sessionTips.exerciseId, exerciseId)
      )
    );
  return row?.tip ?? null;
}

/**
 * The athlete's most recent note on an exercise from any PRIOR session — the
 * "note to self" the coach tip should read back next time.
 */
export async function getLatestExerciseNote(
  exerciseId: string,
  excludeSessionId: string
): Promise<{ note: string; performedAt: Date } | null> {
  const [row] = await db
    .select({
      note: sessionExerciseNotes.note,
      performedAt: workoutSessions.performedAt,
    })
    .from(sessionExerciseNotes)
    .innerJoin(
      workoutSessions,
      eq(sessionExerciseNotes.sessionId, workoutSessions.id)
    )
    .where(
      and(
        eq(sessionExerciseNotes.exerciseId, exerciseId),
        ne(sessionExerciseNotes.sessionId, excludeSessionId)
      )
    )
    .orderBy(desc(workoutSessions.performedAt))
    .limit(1);
  return row ?? null;
}

export type ExerciseHistoryPoint = {
  sessionId: string;
  performedAt: Date;
  topWeightKg: number;
  topReps: number;
  totalSets: number;
  /** Whether every working set reached the top of the rep range that session. */
  hitTopOfRange: boolean;
  /**
   * Deload sessions stay in the history (they happened) but are flagged so
   * progression consumers — plateau detection, the live coach tip — can skip
   * them instead of reading a planned ~60% week as a regression.
   */
  isDeload: boolean;
};

export async function getExerciseHistory(exerciseId: string) {
  const [exercise] = await db
    .select()
    .from(exercises)
    .where(eq(exercises.id, exerciseId));
  if (!exercise) return null;

  // Target rep range, taken from any day that prescribes this exercise.
  const [rx] = await db
    .select({
      targetSets: programDayExercises.targetSets,
      repMin: programDayExercises.repMin,
      repMax: programDayExercises.repMax,
    })
    .from(programDayExercises)
    .where(eq(programDayExercises.exerciseId, exerciseId))
    .limit(1);

  const rows = await db
    .select({
      sessionId: setLogs.sessionId,
      performedAt: workoutSessions.performedAt,
      isDeload: workoutSessions.isDeload,
      weightKg: setLogs.weightKg,
      reps: setLogs.reps,
    })
    .from(setLogs)
    .innerJoin(workoutSessions, eq(setLogs.sessionId, workoutSessions.id))
    .where(eq(setLogs.exerciseId, exerciseId))
    .orderBy(asc(workoutSessions.performedAt));

  // Condense per session: the top set (for the graph) plus the lowest rep count
  // (to decide whether every set hit the top of the range, like allSetsHitTop).
  type Acc = {
    sessionId: string;
    performedAt: Date;
    isDeload: boolean;
    topWeightKg: number;
    topReps: number;
    totalSets: number;
    minReps: number;
  };
  const bySession = new Map<string, Acc>();
  for (const r of rows) {
    const existing = bySession.get(r.sessionId);
    if (!existing) {
      bySession.set(r.sessionId, {
        sessionId: r.sessionId,
        performedAt: r.performedAt,
        isDeload: r.isDeload,
        topWeightKg: r.weightKg,
        topReps: r.reps,
        totalSets: 1,
        minReps: r.reps,
      });
    } else {
      existing.totalSets += 1;
      existing.minReps = Math.min(existing.minReps, r.reps);
      if (r.weightKg > existing.topWeightKg) {
        existing.topWeightKg = r.weightKg;
        existing.topReps = r.reps;
      }
    }
  }

  const points: ExerciseHistoryPoint[] = Array.from(bySession.values()).map(
    (a) => ({
      sessionId: a.sessionId,
      performedAt: a.performedAt,
      isDeload: a.isDeload,
      topWeightKg: a.topWeightKg,
      topReps: a.topReps,
      totalSets: a.totalSets,
      hitTopOfRange: rx
        ? a.totalSets >= rx.targetSets && a.minReps >= rx.repMax
        : false,
    })
  );

  return { exercise, targetRange: rx ?? null, points };
}

/**
 * Every logged set of every completed session, joined to its session date and
 * exercise name/type — the flat feed the statistics page aggregates in
 * TypeScript (see `@/lib/stats`). Ordered oldest-first.
 *
 * Not scoped to a program: stats are about what you lifted, and a lift keeps
 * one identity across plans. Scoping here would hide work done on another plan
 * or in a freestyle session, and break the continuity of every chart.
 */
export async function getStatsRows(): Promise<StatsRow[]> {
  return db
    .select({
      sessionId: setLogs.sessionId,
      performedAt: workoutSessions.performedAt,
      isDeload: workoutSessions.isDeload,
      exerciseId: setLogs.exerciseId,
      exerciseName: exercises.name,
      exerciseType: exercises.type,
      isBodyweightPlus: exercises.isBodyweightPlus,
      weightKg: setLogs.weightKg,
      reps: setLogs.reps,
    })
    .from(setLogs)
    .innerJoin(workoutSessions, eq(setLogs.sessionId, workoutSessions.id))
    .innerJoin(exercises, eq(setLogs.exerciseId, exercises.id))
    .where(isNotNull(workoutSessions.completedAt))
    .orderBy(asc(workoutSessions.performedAt));
}

/**
 * Prescribed rep range per exercise in a program — one entry per exercise
 * (first prescription wins, mirroring getExerciseHistory's `limit 1`). Feeds
 * plateau detection on the stats page.
 */
export async function getExerciseRepRanges(
  programId: string
): Promise<Map<string, RepRange>> {
  const rows = await db
    .select({
      exerciseId: programDayExercises.exerciseId,
      targetSets: programDayExercises.targetSets,
      repMin: programDayExercises.repMin,
      repMax: programDayExercises.repMax,
    })
    .from(programDayExercises)
    .innerJoin(programDays, eq(programDayExercises.dayId, programDays.id))
    .where(eq(programDays.programId, programId));

  const byExercise = new Map<string, RepRange>();
  for (const r of rows) {
    if (!byExercise.has(r.exerciseId)) {
      byExercise.set(r.exerciseId, {
        targetSets: r.targetSets,
        repMin: r.repMin,
        repMax: r.repMax,
      });
    }
  }
  return byExercise;
}

/**
 * Assemble everything the AI coach needs from the active program: the training
 * round + deload state, and each prescribed exercise with its recent sessions
 * (most-recent-first), scoped to this program. Returns null when no program is
 * active. The route handler turns this into a brief via `buildCoachingBrief`.
 */
export async function getCoachingInput(): Promise<CoachingSnapshot | null> {
  const program = await getActiveProgram();
  if (!program) return null;

  // Same round/deload state the home page uses — including the postponed
  // deload, so the coach never briefs a deload the athlete has skipped.
  const round = await getRoundState();

  // Distinct exercises prescribed anywhere in this program, each with a
  // representative rep range (an exercise can appear on several days — take its
  // first listing, in program order).
  const prescriptions = await db
    .select({
      exerciseId: exercises.id,
      name: exercises.name,
      type: exercises.type,
      injuryNote: exercises.injuryNote,
      isBodyweightPlus: exercises.isBodyweightPlus,
      targetSets: programDayExercises.targetSets,
      repMin: programDayExercises.repMin,
      repMax: programDayExercises.repMax,
    })
    .from(programDayExercises)
    .innerJoin(programDays, eq(programDayExercises.dayId, programDays.id))
    .innerJoin(exercises, eq(programDayExercises.exerciseId, exercises.id))
    .where(eq(programDays.programId, program.id))
    .orderBy(asc(programDays.orderIndex), asc(programDayExercises.orderIndex));

  const byExercise = new Map<string, (typeof prescriptions)[number]>();
  for (const p of prescriptions) {
    if (!byExercise.has(p.exerciseId)) byExercise.set(p.exerciseId, p);
  }

  // Every logged set of the prescribed exercises, newest session first. One
  // pass groups rows into per-exercise, per-session buckets while preserving
  // that order.
  //
  // Not scoped to the program: a lift's history follows the exercise, so
  // training it on another plan or in a freestyle session is still training it
  // — the coach must brief on the athlete's actual latest numbers. The
  // prescription list above still bounds this to what the active plan trains.
  //
  // Deload sessions are excluded: the progression flags (READY / PLATEAU) and
  // the model's read of the trend must compare normal working sessions — a
  // ~60% deload session would otherwise register as a regression and reset the
  // plateau streak.
  const logRows = await db
    .select({
      exerciseId: setLogs.exerciseId,
      sessionId: setLogs.sessionId,
      performedAt: workoutSessions.performedAt,
      weightKg: setLogs.weightKg,
      reps: setLogs.reps,
    })
    .from(setLogs)
    .innerJoin(workoutSessions, eq(setLogs.sessionId, workoutSessions.id))
    .where(eq(workoutSessions.isDeload, false))
    .orderBy(desc(workoutSessions.performedAt), asc(setLogs.setNumber));

  const sessionsByExercise = new Map<string, SnapshotSession[]>();
  const sessionLookup = new Map<string, Map<string, SnapshotSession>>();
  for (const r of logRows) {
    let perEx = sessionLookup.get(r.exerciseId);
    if (!perEx) {
      perEx = new Map();
      sessionLookup.set(r.exerciseId, perEx);
      sessionsByExercise.set(r.exerciseId, []);
    }
    let session = perEx.get(r.sessionId);
    if (!session) {
      session = { performedAt: r.performedAt, sets: [] };
      perEx.set(r.sessionId, session);
      sessionsByExercise.get(r.exerciseId)!.push(session);
    }
    session.sets.push({ weightKg: r.weightKg, reps: r.reps });
  }

  // Latest athlete note per exercise — free-text session notes are the athlete
  // talking to the coach ("shoulder felt off"), so the brief carries them.
  const noteRows = await db
    .select({
      exerciseId: sessionExerciseNotes.exerciseId,
      note: sessionExerciseNotes.note,
      performedAt: workoutSessions.performedAt,
    })
    .from(sessionExerciseNotes)
    .innerJoin(
      workoutSessions,
      eq(sessionExerciseNotes.sessionId, workoutSessions.id)
    )
    // Un-scoped for the same reason as the set logs above: a note left during
    // a freestyle or other-plan session is still the athlete talking to you.
    .orderBy(desc(workoutSessions.performedAt));
  const latestNoteByExercise = new Map<
    string,
    { note: string; performedAt: Date }
  >();
  for (const n of noteRows) {
    if (!latestNoteByExercise.has(n.exerciseId)) {
      latestNoteByExercise.set(n.exerciseId, {
        note: n.note,
        performedAt: n.performedAt,
      });
    }
  }

  const exerciseSnapshots: ExerciseSnapshot[] = Array.from(
    byExercise,
    ([exerciseId, p]): ExerciseSnapshot => ({
      name: p.name,
      type: p.type,
      injuryNote: p.injuryNote,
      isBodyweightPlus: p.isBodyweightPlus,
      rx: { targetSets: p.targetSets, repMin: p.repMin, repMax: p.repMax },
      sessions: sessionsByExercise.get(exerciseId) ?? [],
      lastNote: latestNoteByExercise.get(exerciseId) ?? null,
    })
  );

  return {
    programName: program.name,
    roundNumber: round.displayRound,
    isDeload: round.isDeload,
    exercises: exerciseSnapshots,
  };
}

/** The whole exercise library, alphabetised — for the editor's exercise picker. */
export async function getExerciseLibrary() {
  return db.select().from(exercises).orderBy(asc(exercises.name));
}

/**
 * All programs (active first, then newest), for the program switcher. The
 * reserved freestyle program is excluded — it holds off-plan sessions and is
 * never something you switch to or edit.
 */
export async function getAllPrograms() {
  return db
    .select()
    .from(programs)
    .where(ne(programs.id, FREESTYLE_PROGRAM_ID))
    .orderBy(desc(programs.isActive), desc(programs.createdAt));
}

/** Every bodyweight weigh-in, oldest first (for the weekly-average chart). */
export async function getBodyweightEntries() {
  return db
    .select()
    .from(bodyweightLogs)
    .orderBy(asc(bodyweightLogs.measuredAt));
}

/** Progress photos, newest first (for the gallery). */
export async function getProgressPhotos() {
  return db
    .select()
    .from(progressPhotos)
    .orderBy(desc(progressPhotos.takenAt));
}

// --- Home "ledger" + week rail (Ember redesign) ---------------------------

export type HomeLedger = {
  /** Stored day name; not shown for a catch-up session (see isCatchUp). */
  dayName: string;
  /** The session is a catch-up session, labelled from the dictionaries. */
  isCatchUp: boolean;
  /** ISO weekday of the session (1 = Monday … 7 = Sunday). */
  weekday: number;
  performedAt: Date;
  /** Total weight moved, in kg (Σ weight × reps). */
  volumeKg: number;
  /** Wall-clock minutes from start to completion, or null if not finished. */
  durationMin: number | null;
  /** Exercises whose best set beat their previous best — a PR. */
  prCount: number;
  /** The heaviest PR's headline (e.g. "RDL · 100 kg ×8"), null when no PR. */
  prDetail: {
    name: string;
    weightKg: number;
    reps: number;
    isBodyweightPlus: boolean;
  } | null;
};

/**
 * The most recently completed session, condensed to the ledger card's three
 * headline stats. PRs are detected per exercise: a session's best set weight
 * beating that exercise's best in any earlier session (mirrors the receipt).
 * Returns null when no session has been completed yet.
 */
export async function getHomeLedger(): Promise<HomeLedger | null> {
  const [session] = await db
    .select({
      id: workoutSessions.id,
      performedAt: workoutSessions.performedAt,
      completedAt: workoutSessions.completedAt,
      dayId: workoutSessions.dayId,
      dayName: programDays.name,
    })
    .from(workoutSessions)
    .innerJoin(programDays, eq(workoutSessions.dayId, programDays.id))
    // Not scoped to the active program: your last workout is your last
    // workout, whichever plan it came from — switching plans must not blank
    // the card.
    .where(isNotNull(workoutSessions.completedAt))
    .orderBy(desc(workoutSessions.performedAt))
    .limit(1);

  if (!session) return null;

  const logs = await db
    .select({ exerciseId: setLogs.exerciseId, weightKg: setLogs.weightKg, reps: setLogs.reps })
    .from(setLogs)
    .where(eq(setLogs.sessionId, session.id));

  const volumeKg = logs.reduce((sum, l) => sum + l.weightKg * l.reps, 0);
  // Wall-clock duration; sessions resumed hours/days later would show absurd
  // numbers, so anything past 4h reads as "no meaningful duration".
  const rawMin = session.completedAt
    ? Math.max(
        1,
        Math.round(
          (session.completedAt.getTime() - session.performedAt.getTime()) / 60000
        )
      )
    : null;
  const durationMin = rawMin != null && rawMin <= 240 ? rawMin : null;

  // Best set per exercise in this session (heaviest weight, most reps at it).
  const bestNow = new Map<string, { weightKg: number; reps: number }>();
  for (const l of logs) {
    const cur = bestNow.get(l.exerciseId);
    if (
      !cur ||
      l.weightKg > cur.weightKg ||
      (l.weightKg === cur.weightKg && l.reps > cur.reps)
    ) {
      bestNow.set(l.exerciseId, { weightKg: l.weightKg, reps: l.reps });
    }
  }

  // Best weight per exercise across every earlier session, on any plan — a lift
  // shares one identity (and one history) wherever it's prescribed, so a PR is
  // measured against everything you've lifted, not just the active plan.
  const prs: { exerciseId: string; weightKg: number; reps: number }[] = [];
  if (bestNow.size > 0) {
    const priorRows = await db
      .select({ exerciseId: setLogs.exerciseId, weightKg: setLogs.weightKg })
      .from(setLogs)
      .innerJoin(workoutSessions, eq(setLogs.sessionId, workoutSessions.id))
      .where(lt(workoutSessions.performedAt, session.performedAt));

    const bestPrior = new Map<string, number>();
    for (const r of priorRows) {
      bestPrior.set(
        r.exerciseId,
        Math.max(bestPrior.get(r.exerciseId) ?? 0, r.weightKg)
      );
    }

    for (const [exerciseId, now] of bestNow) {
      const prior = bestPrior.get(exerciseId);
      if (prior != null && now.weightKg > prior) {
        prs.push({ exerciseId, weightKg: now.weightKg, reps: now.reps });
      }
    }
  }

  // Headline: the heaviest PR, named — "RDL 100 kg ×8" in the ledger caption.
  let prDetail: HomeLedger["prDetail"] = null;
  if (prs.length > 0) {
    const top = prs.reduce((a, b) => (b.weightKg > a.weightKg ? b : a));
    const [exRow] = await db
      .select({
        name: exercises.name,
        isBodyweightPlus: exercises.isBodyweightPlus,
      })
      .from(exercises)
      .where(eq(exercises.id, top.exerciseId));
    if (exRow) {
      prDetail = {
        name: exRow.name,
        weightKg: top.weightKg,
        reps: top.reps,
        isBodyweightPlus: exRow.isBodyweightPlus,
      };
    }
  }

  return {
    dayName: session.dayName,
    isCatchUp: session.dayId === CATCHUP_DAY_ID,
    // The weekday the session actually happened on, not the day's plan slot.
    weekday: isoWeekday(session.performedAt),
    performedAt: session.performedAt,
    volumeKg,
    durationMin,
    prCount: prs.length,
    prDetail,
  };
}

/** One photo's metadata — for serving its bytes with the right content type. */
export async function getPhoto(id: string) {
  const [photo] = await db
    .select()
    .from(progressPhotos)
    .where(eq(progressPhotos.id, id));
  return photo ?? null;
}
