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
import { and, asc, count, desc, eq, gte, inArray, isNull, lt, max } from "drizzle-orm";
import { nanoid } from "nanoid";
import { computeTrainingWeek } from "@/lib/progression";
import { getSetting, setSetting } from "@/lib/settings-store";
import {
  ROUND_KEYS,
  ensureRoundCurrent,
  getRoundLeftovers,
  getStoredRound,
  getStoredRoundProgress,
  isRestDayAt,
} from "@/lib/round";
import { formatRestWeekdays, mayStartSession } from "@/lib/rotation";
import {
  FREESTYLE_DAY_ID,
  FREESTYLE_PROGRAM_ID,
  FREESTYLE_PROGRAM_NAME,
  FREESTYLE_RX,
} from "@/lib/freestyle";
import { CATCHUP_DAY_ID, catchUpSizeOf } from "@/lib/catchup";
import { formatSecondaryMuscles, parseMuscle, parseSecondaryMuscles, type Muscle } from "@/lib/muscles";
import { muscleTagsFor } from "@/lib/exercise-catalog";
import type { RoundProgressView } from "@/lib/queries";

// --- Settings (key/value app state) ---

// Moved to settings-store.ts; re-exported so existing imports keep working.
export { getSetting, setSetting } from "@/lib/settings-store";

// --- Sessions ---

/**
 * Start today's session for a day, or resume one already in progress today.
 * A new session is refused (null) on a rest weekday. Otherwise it belongs to
 * the current round (moving the round on first if it is complete) and takes
 * the round's deload flag. Also records the training-week number, and seeds
 * the training start date the very first time a session is created.
 */
export async function startOrResumeSession(
  dayId: string
): Promise<string | null> {
  const [day] = await db
    .select()
    .from(programDays)
    .where(eq(programDays.id, dayId));
  if (!day) throw new Error(`Unknown program day: ${dayId}`);

  const now = new Date();

  // Resume an unfinished session for this day logged earlier today.
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfTomorrow = new Date(startOfToday.getTime() + 24 * 60 * 60 * 1000);
  const [existing] = await db
    .select()
    .from(workoutSessions)
    .where(
      and(
        eq(workoutSessions.dayId, dayId),
        isNull(workoutSessions.completedAt),
        gte(workoutSessions.performedAt, startOfToday),
        lt(workoutSessions.performedAt, startOfTomorrow)
      )
    )
    .orderBy(desc(workoutSessions.performedAt));
  if (!mayStartSession(await isRestDayAt(now), existing !== undefined)) {
    return null;
  }
  if (existing) return existing.id;

  const round = await ensureRoundCurrent(now);
  const weekNumber = await currentTrainingWeek(now);

  const id = nanoid();
  await db.insert(workoutSessions).values({
    id,
    programId: day.programId,
    dayId,
    performedAt: now,
    weekNumber,
    roundNumber: round.round,
    isDeload: round.isDeload,
  });
  return id;
}

/**
 * Create (once) the reserved program that freestyle and catch-up days hang
 * off. Idempotent: the fixed id means this inserts on first use only.
 */
async function ensureReservedProgram(): Promise<void> {
  const [program] = await db
    .select({ id: programs.id })
    .from(programs)
    .where(eq(programs.id, FREESTYLE_PROGRAM_ID));
  if (!program) {
    await db.insert(programs).values({
      id: FREESTYLE_PROGRAM_ID,
      name: FREESTYLE_PROGRAM_NAME,
      // Never active: it's not a plan you train, just a home for off-plan
      // sessions. getAllPrograms filters it out of the switcher entirely.
      isActive: false,
    });
  }
}

/**
 * Create (once) the reserved program + day that freestyle sessions hang off.
 * Idempotent: fixed ids mean this inserts on first use and no-ops afterwards.
 */
async function ensureFreestyleDay(): Promise<void> {
  await ensureReservedProgram();

  const [day] = await db
    .select({ id: programDays.id })
    .from(programDays)
    .where(eq(programDays.id, FREESTYLE_DAY_ID));
  if (!day) {
    await db.insert(programDays).values({
      id: FREESTYLE_DAY_ID,
      programId: FREESTYLE_PROGRAM_ID,
      name: FREESTYLE_PROGRAM_NAME,
      // 0 is outside the ISO 1–7 range: this reserved day is never a
      // weekday slot of a plan.
      dayOfWeek: 0,
      orderIndex: 0,
    });
  }
}

/**
 * Start (or resume) today's freestyle session — an off-plan workout where
 * exercises are chosen as you go. Deliberately separate from the scheduled
 * day: training off-plan must not tick off a workout you still intend to do.
 *
 * The reserved day carries no prescriptions; the session's exercises are
 * whatever gets logged into it. Like a plan session, a new one is refused
 * (null) on a rest weekday and is stamped with the current round.
 */
export async function startFreestyleSession(): Promise<string | null> {
  await ensureFreestyleDay();

  const now = new Date();

  // Resume an unfinished freestyle session from earlier today rather than
  // starting a second one (same rule as scheduled sessions).
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfTomorrow = new Date(startOfToday.getTime() + 24 * 60 * 60 * 1000);
  const [existing] = await db
    .select()
    .from(workoutSessions)
    .where(
      and(
        eq(workoutSessions.dayId, FREESTYLE_DAY_ID),
        isNull(workoutSessions.completedAt),
        gte(workoutSessions.performedAt, startOfToday),
        lt(workoutSessions.performedAt, startOfTomorrow)
      )
    )
    .orderBy(desc(workoutSessions.performedAt));
  if (!mayStartSession(await isRestDayAt(now), existing !== undefined)) {
    return null;
  }
  if (existing) return existing.id;

  const round = await ensureRoundCurrent(now);
  const weekNumber = await currentTrainingWeek(now);

  const id = nanoid();
  await db.insert(workoutSessions).values({
    id,
    programId: FREESTYLE_PROGRAM_ID,
    dayId: FREESTYLE_DAY_ID,
    performedAt: now,
    weekNumber,
    roundNumber: round.round,
    // A freestyle workout is whatever you make it — the planned deload applies
    // to the plan, so don't stamp these as deload sessions (which would also
    // exclude them from progression history).
    isDeload: false,
  });
  return id;
}

/**
 * Create (once) the reserved day catch-up sessions are stamped with. Like the
 * freestyle day it lives under the reserved program and carries no
 * prescriptions: a catch-up session's exercises are its frozen entries.
 */
async function ensureCatchUpDay(): Promise<void> {
  await ensureReservedProgram();
  const [day] = await db
    .select({ id: programDays.id })
    .from(programDays)
    .where(eq(programDays.id, CATCHUP_DAY_ID));
  if (!day) {
    await db.insert(programDays).values({
      id: CATCHUP_DAY_ID,
      programId: FREESTYLE_PROGRAM_ID,
      // Never shown: the UI labels catch-up from the dictionaries.
      name: "Catch-up",
      dayOfWeek: 0,
      orderIndex: 1,
    });
  }
}

/**
 * Start (or resume) the round's catch-up session. An unfinished one started
 * today is resumed. Otherwise a new one is refused (null) on a rest weekday,
 * and unless catch-up is open or next with something to suggest. The new
 * session belongs to the active plan and the current round (moved on first
 * if complete), and freezes the suggestion into its entries, so the list does
 * not shift while sets are logged.
 */
export async function startCatchUpSession(): Promise<string | null> {
  const now = new Date();
  const [startOfToday, startOfTomorrow] = todayBounds(now);
  const [existing] = await db
    .select({ id: workoutSessions.id })
    .from(workoutSessions)
    .where(
      and(
        eq(workoutSessions.dayId, CATCHUP_DAY_ID),
        isNull(workoutSessions.completedAt),
        gte(workoutSessions.performedAt, startOfToday),
        lt(workoutSessions.performedAt, startOfTomorrow)
      )
    )
    .orderBy(desc(workoutSessions.performedAt));
  if (existing) return existing.id;
  if (!mayStartSession(await isRestDayAt(now), false)) return null;

  const round = await ensureRoundCurrent(now);
  const { status, picks } = round.catchUp;
  if (!(status === "next" || status === "open") || picks.length === 0) {
    return null;
  }
  const programId = round.days[0]?.programId;
  if (!programId) return null;

  await ensureCatchUpDay();
  const weekNumber = await currentTrainingWeek(now);

  const id = nanoid();
  await db.transaction(async (tx) => {
    await tx.insert(workoutSessions).values({
      id,
      programId,
      dayId: CATCHUP_DAY_ID,
      performedAt: now,
      weekNumber,
      roundNumber: round.round,
      isDeload: false,
    });
    await tx.insert(catchUpEntries).values(
      picks.map((p, i) => ({
        id: nanoid(),
        sessionId: id,
        exerciseId: p.exerciseId,
        orderIndex: i,
        targetSets: p.targetSets,
        repMin: p.repMin,
        repMax: p.repMax,
        isMust: p.isMust,
        reasonMuscle: p.reason?.muscle ?? null,
        reasonDone: p.reason?.done ?? null,
        reasonPlanned: p.reason?.planned ?? null,
      }))
    );
  });
  return id;
}

/**
 * Skip the round's catch-up, recorded against the round. Only while catch-up
 * is next (every plan day done); otherwise a no-op, so a stale page cannot
 * skip a catch-up that is not due.
 */
export async function skipCatchUp(): Promise<void> {
  const state = await ensureRoundCurrent();
  if (state.catchUp.status !== "next") return;
  await setSetting(ROUND_KEYS.catchUpSkipped, String(state.round));
}

/**
 * Add an exercise to a catch-up session's list, at the end. It takes the
 * sets and rep range of its current leftover (the first in plan order) when
 * it has one, else the freestyle default as an extra. No-op for any other
 * session, or when the exercise is already listed.
 */
export async function addCatchUpEntry(
  sessionId: string,
  exerciseId: string
): Promise<void> {
  if (!(await isCatchUpSession(sessionId))) return;
  const [existing] = await db
    .select({ id: catchUpEntries.id })
    .from(catchUpEntries)
    .where(
      and(
        eq(catchUpEntries.sessionId, sessionId),
        eq(catchUpEntries.exerciseId, exerciseId)
      )
    );
  if (existing) return;

  const leftover = (await getRoundLeftovers()).find(
    (l) => l.exerciseId === exerciseId
  );
  const rx = leftover
    ? {
        targetSets: leftover.targetSets,
        repMin: leftover.repMin,
        repMax: leftover.repMax,
        isMust: !leftover.isExtra,
      }
    : { ...FREESTYLE_RX, isMust: false };
  // After the last entry rather than at the count: a dropped entry leaves a gap.
  const [{ last }] = await db
    .select({ last: max(catchUpEntries.orderIndex) })
    .from(catchUpEntries)
    .where(eq(catchUpEntries.sessionId, sessionId));
  await db.insert(catchUpEntries).values({
    id: nanoid(),
    sessionId,
    exerciseId,
    orderIndex: last === null ? 0 : last + 1,
    ...rx,
    reasonMuscle: null,
    reasonDone: null,
    reasonPlanned: null,
  });
}

/**
 * Drop an exercise from a catch-up session's list. Refused (no-op) once a set
 * of it is logged in the session, so logged work never loses its entry.
 */
export async function removeCatchUpEntry(
  sessionId: string,
  exerciseId: string
): Promise<void> {
  const [{ c }] = await db
    .select({ c: count() })
    .from(setLogs)
    .where(
      and(eq(setLogs.sessionId, sessionId), eq(setLogs.exerciseId, exerciseId))
    );
  if (Number(c) > 0) return;
  await db
    .delete(catchUpEntries)
    .where(
      and(
        eq(catchUpEntries.sessionId, sessionId),
        eq(catchUpEntries.exerciseId, exerciseId)
      )
    );
}

async function isCatchUpSession(sessionId: string): Promise<boolean> {
  const [session] = await db
    .select({ dayId: workoutSessions.dayId })
    .from(workoutSessions)
    .where(eq(workoutSessions.id, sessionId));
  return session?.dayId === CATCHUP_DAY_ID;
}

/** Local midnight of `now`'s day and of the next. */
function todayBounds(now: Date): [Date, Date] {
  return [
    new Date(now.getFullYear(), now.getMonth(), now.getDate()),
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1),
  ];
}

/**
 * Training week for a session created now, seeding the training start date the
 * very first time (that's when week counting begins).
 */
async function currentTrainingWeek(now: Date): Promise<number> {
  let startIso = await getSetting("trainingStartDate");
  if (!startIso) {
    startIso = now.toISOString();
    await setSetting("trainingStartDate", startIso);
  }
  return computeTrainingWeek(new Date(startIso), now);
}

/**
 * Restart the program clock: week counting begins again today, and the
 * displayed round starts over at 1 (with it the deload cadence). The round
 * identity still moves forward, so no old session carries the new round.
 * Logged sessions, weights, and bodyweight are untouched.
 */
export async function resetTrainingProgress() {
  await setSetting("trainingStartDate", new Date().toISOString());
  const current = await getStoredRound();
  await setSetting(ROUND_KEYS.current, String(current + 1));
  await setSetting(ROUND_KEYS.base, String(current));
  await setSetting(ROUND_KEYS.postponed, "");
}

/** Store the athlete's rest weekdays (ISO 1–7); [] means no rest days. */
export async function setRestWeekdays(weekdays: number[]) {
  await setSetting(ROUND_KEYS.restWeekdays, formatRestWeekdays(weekdays));
}

/**
 * Skip the deload for the current round (recorded against that round). Refused
 * (no-op) once a deload session of the round exists, so a stale page cannot
 * leave the round half-deloaded.
 */
export async function postponeDeload() {
  const { round, deloadStarted } = await ensureRoundCurrent();
  if (deloadStarted) return;
  await setSetting(ROUND_KEYS.postponed, String(round));
}

/**
 * Finish a session. Returns the stored round's progress as it reads now,
 * with the next day's name resolved, for the finish receipt.
 */
export async function completeSession(
  sessionId: string
): Promise<RoundProgressView> {
  await db
    .update(workoutSessions)
    .set({ completedAt: new Date() })
    .where(eq(workoutSessions.id, sessionId));

  const { done, total, next } = await getStoredRoundProgress();
  if (next?.kind !== "day") return { done, total, next };
  const [day] = await db
    .select({ name: programDays.name })
    .from(programDays)
    .where(eq(programDays.id, next.id));
  return { done, total, next: day ? { kind: "day", name: day.name } : null };
}

/** Reopen a finished session (clears completedAt) so it resumes as in-progress. */
export async function reopenSession(sessionId: string) {
  await db
    .update(workoutSessions)
    .set({ completedAt: null })
    .where(eq(workoutSessions.id, sessionId));
}

// --- Set logs ---

export type LogSetInput = {
  sessionId: string;
  exerciseId: string;
  weightKg: number;
  reps: number;
};

export async function logSet(input: LogSetInput) {
  const [{ c }] = await db
    .select({ c: count() })
    .from(setLogs)
    .where(
      and(
        eq(setLogs.sessionId, input.sessionId),
        eq(setLogs.exerciseId, input.exerciseId)
      )
    );
  const setNumber = Number(c) + 1;
  const id = nanoid();
  await db.insert(setLogs).values({
    id,
    sessionId: input.sessionId,
    exerciseId: input.exerciseId,
    setNumber,
    weightKg: input.weightKg,
    reps: input.reps,
  });
  return { id, setNumber, weightKg: input.weightKg, reps: input.reps };
}

export async function updateSet(
  id: string,
  values: { weightKg: number; reps: number }
) {
  await db.update(setLogs).set(values).where(eq(setLogs.id, id));
}

/**
 * Delete a set and renumber the exercise's remaining sets to a dense 1..n
 * sequence. Without the reindex, deleting a middle set leaves a gap that the
 * next `logSet` (which numbers by count+1) would collide with, scrambling the
 * order when the session is reloaded.
 */
export async function deleteSet(id: string) {
  const [row] = await db
    .select({ sessionId: setLogs.sessionId, exerciseId: setLogs.exerciseId })
    .from(setLogs)
    .where(eq(setLogs.id, id));
  await db.delete(setLogs).where(eq(setLogs.id, id));
  if (!row) return;

  const remaining = await db
    .select({ id: setLogs.id })
    .from(setLogs)
    .where(
      and(
        eq(setLogs.sessionId, row.sessionId),
        eq(setLogs.exerciseId, row.exerciseId)
      )
    )
    .orderBy(asc(setLogs.setNumber), asc(setLogs.createdAt));

  await Promise.all(
    remaining.map((s, i) =>
      db.update(setLogs).set({ setNumber: i + 1 }).where(eq(setLogs.id, s.id))
    )
  );
}

// --- Per-exercise notes ---

export type UpsertNoteInput = {
  sessionId: string;
  exerciseId: string;
  note: string;
};

export async function upsertExerciseNote({
  sessionId,
  exerciseId,
  note,
}: UpsertNoteInput) {
  const trimmed = note.trim();
  const [existing] = await db
    .select()
    .from(sessionExerciseNotes)
    .where(
      and(
        eq(sessionExerciseNotes.sessionId, sessionId),
        eq(sessionExerciseNotes.exerciseId, exerciseId)
      )
    );

  if (!trimmed) {
    if (existing) {
      await db
        .delete(sessionExerciseNotes)
        .where(eq(sessionExerciseNotes.id, existing.id));
    }
    return;
  }

  if (existing) {
    await db
      .update(sessionExerciseNotes)
      .set({ note: trimmed, updatedAt: new Date() })
      .where(eq(sessionExerciseNotes.id, existing.id));
  } else {
    await db.insert(sessionExerciseNotes).values({
      id: nanoid(),
      sessionId,
      exerciseId,
      note: trimmed,
    });
  }
}

/**
 * Store a pre-generated coach tip for one exercise of a session (overwrites an
 * existing one — the athlete's explicit "retry" regenerates in place).
 */
export async function saveSessionTip(
  sessionId: string,
  exerciseId: string,
  tip: string
) {
  await db
    .insert(sessionTips)
    .values({ id: nanoid(), sessionId, exerciseId, tip })
    .onConflictDoUpdate({
      target: [sessionTips.sessionId, sessionTips.exerciseId],
      set: { tip, createdAt: new Date() },
    });
}

// --- Program editor: prescriptions (which exercises a day contains) ---

export type PrescriptionInput = {
  dayId: string;
  exerciseId: string;
  targetSets: number;
  repMin: number;
  repMax: number;
};

// Prescription and exercise edits can create a leftover or change the
// catch-up suggestion, which would make a complete round read as open again:
// each one persists the move to the next round first (no rewind).

export async function addExerciseToDay(input: PrescriptionInput) {
  await ensureRoundCurrent();
  const [{ c }] = await db
    .select({ c: count() })
    .from(programDayExercises)
    .where(eq(programDayExercises.dayId, input.dayId));
  const id = nanoid();
  await db.insert(programDayExercises).values({
    id,
    dayId: input.dayId,
    exerciseId: input.exerciseId,
    orderIndex: Number(c),
    targetSets: input.targetSets,
    repMin: input.repMin,
    repMax: input.repMax,
  });
  return id;
}

export async function updatePrescription(
  id: string,
  values: { targetSets: number; repMin: number; repMax: number }
) {
  await ensureRoundCurrent();
  await db
    .update(programDayExercises)
    .set(values)
    .where(eq(programDayExercises.id, id));
}

export async function removePrescription(id: string) {
  await db.delete(programDayExercises).where(eq(programDayExercises.id, id));
}

/**
 * Replace which exercise a prescription points at, keeping its slot in the
 * day and its sets/rep range. Logged history stays with the old exercise —
 * setLogs are keyed by exerciseId, not by prescription.
 */
export async function swapPrescriptionExercise(id: string, exerciseId: string) {
  await ensureRoundCurrent();
  await db
    .update(programDayExercises)
    .set({ exerciseId })
    .where(eq(programDayExercises.id, id));
}

/** Mark a prescription as an extra (skippable without owing it) or a must. */
export async function setPrescriptionExtra(
  id: string,
  isExtra: boolean
): Promise<void> {
  await ensureRoundCurrent();
  await db
    .update(programDayExercises)
    .set({ isExtra })
    .where(eq(programDayExercises.id, id));
}

/** Swap a prescription's order with its neighbour within the same day. */
export async function reorderPrescription(id: string, direction: "up" | "down") {
  const [row] = await db
    .select()
    .from(programDayExercises)
    .where(eq(programDayExercises.id, id));
  if (!row) return;

  const siblings = await db
    .select()
    .from(programDayExercises)
    .where(eq(programDayExercises.dayId, row.dayId))
    .orderBy(asc(programDayExercises.orderIndex));

  const idx = siblings.findIndex((s) => s.id === id);
  const swapIdx = direction === "up" ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= siblings.length) return;

  const a = siblings[idx];
  const b = siblings[swapIdx];
  await db
    .update(programDayExercises)
    .set({ orderIndex: b.orderIndex })
    .where(eq(programDayExercises.id, a.id));
  await db
    .update(programDayExercises)
    .set({ orderIndex: a.orderIndex })
    .where(eq(programDayExercises.id, b.id));
}

// --- Program editor: training days ---

/**
 * Append a day at the end of the plan's order. The weekday column is no longer
 * used (days run in plan order), so it gets the constant 0.
 */
export async function addProgramDay(input: { programId: string; name: string }) {
  // A new day of the active plan would make a complete round read as open
  // again: persist the move to the next round first.
  await ensureRoundCurrent();
  // After the last day rather than at the day count: removing a middle day
  // leaves a gap, and the count would then tie with the last day's index.
  const [{ last }] = await db
    .select({ last: max(programDays.orderIndex) })
    .from(programDays)
    .where(eq(programDays.programId, input.programId));
  const id = nanoid();
  await db.insert(programDays).values({
    id,
    programId: input.programId,
    name: input.name.trim() || "New day",
    dayOfWeek: 0,
    orderIndex: last === null ? 0 : last + 1,
  });
  return id;
}

export async function renameDay(id: string, name: string) {
  await db
    .update(programDays)
    .set({ name: name.trim() || "Untitled day" })
    .where(eq(programDays.id, id));
}

/**
 * Move a day one place up or down in its plan's order, like
 * reorderPrescription. The plan is renumbered 0..n-1 in the new order, so
 * days that shared an orderIndex still move.
 */
export async function reorderDay(id: string, direction: "up" | "down") {
  const [row] = await db.select().from(programDays).where(eq(programDays.id, id));
  if (!row) return;

  const siblings = await db
    .select()
    .from(programDays)
    .where(eq(programDays.programId, row.programId))
    .orderBy(asc(programDays.orderIndex));

  const idx = siblings.findIndex((s) => s.id === id);
  const swapIdx = direction === "up" ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= siblings.length) return;

  [siblings[idx], siblings[swapIdx]] = [siblings[swapIdx], siblings[idx]];
  await Promise.all(
    siblings.map((s, i) =>
      s.orderIndex === i
        ? undefined
        : db.update(programDays).set({ orderIndex: i }).where(eq(programDays.id, s.id))
    )
  );
}

/** Removing a day cascades to its prescriptions (FK onDelete: cascade). */
export async function removeDay(id: string) {
  await db.delete(programDays).where(eq(programDays.id, id));
}

// --- Program editor: exercise library ---

export async function createExercise(input: {
  name: string;
  type: ExerciseType;
  defaultRestSeconds: number;
  isBodyweightPlus?: boolean;
  injuryNote?: string | null;
}) {
  const id = nanoid();
  const name = input.name.trim();
  // Tagged from the catalog by name; no match leaves the exercise untagged.
  const tags = muscleTagsFor(name);
  await db.insert(exercises).values({
    id,
    name,
    type: input.type,
    defaultRestSeconds: input.defaultRestSeconds,
    isBodyweightPlus: input.isBodyweightPlus ?? false,
    injuryNote: input.injuryNote?.trim() || null,
    primaryMuscle: tags?.primary ?? null,
    secondaryMuscles: tags
      ? formatSecondaryMuscles(tags.secondary, tags.primary)
      : null,
  });
  return id;
}

export async function updateExercise(
  id: string,
  values: {
    name?: string;
    type?: ExerciseType;
    defaultRestSeconds?: number;
    isBodyweightPlus?: boolean;
    injuryNote?: string | null;
    primaryMuscle?: Muscle | null;
    secondaryMuscles?: Muscle[];
  }
) {
  // Muscle tags change the catch-up suggestion (no rewind, see above).
  await ensureRoundCurrent();
  const patch: Partial<typeof exercises.$inferInsert> = { updatedAt: new Date() };
  if (values.name !== undefined) patch.name = values.name.trim();
  if (values.type !== undefined) patch.type = values.type;
  if (values.defaultRestSeconds !== undefined)
    patch.defaultRestSeconds = values.defaultRestSeconds;
  if (values.isBodyweightPlus !== undefined)
    patch.isBodyweightPlus = values.isBodyweightPlus;
  if (values.injuryNote !== undefined)
    patch.injuryNote = values.injuryNote?.trim() || null;
  if (values.primaryMuscle !== undefined || values.secondaryMuscles !== undefined) {
    // Secondaries never repeat the primary, so both are written together,
    // the one not given taken from the stored row.
    const [stored] = await db
      .select({
        primaryMuscle: exercises.primaryMuscle,
        secondaryMuscles: exercises.secondaryMuscles,
      })
      .from(exercises)
      .where(eq(exercises.id, id));
    const primary =
      values.primaryMuscle !== undefined
        ? values.primaryMuscle
        : parseMuscle(stored?.primaryMuscle ?? null);
    const secondary =
      values.secondaryMuscles ?? parseSecondaryMuscles(stored?.secondaryMuscles ?? null);
    patch.primaryMuscle = primary;
    patch.secondaryMuscles = formatSecondaryMuscles(secondary, primary);
  }
  await db.update(exercises).set(patch).where(eq(exercises.id, id));
}

// --- Program editor: programs ---

/**
 * A plan's catch-up switch and size (clamped through catchUpSizeOf). Turning
 * catch-up on, or a larger size, would make a complete round read as open
 * again: persist the move to the next round first.
 */
export async function setCatchUpSettings(
  programId: string,
  input: { enabled?: boolean; size?: number }
): Promise<void> {
  await ensureRoundCurrent();
  const patch: Partial<typeof programs.$inferInsert> = { updatedAt: new Date() };
  if (input.enabled !== undefined) patch.catchUpEnabled = input.enabled;
  if (input.size !== undefined) patch.catchUpSize = catchUpSizeOf(input.size);
  await db.update(programs).set(patch).where(eq(programs.id, programId));
}

/** Create a new (inactive) program — activate it separately with setActiveProgram. */
export async function createProgram(name: string) {
  const id = nanoid();
  await db
    .insert(programs)
    .values({ id, name: name.trim() || "New program", isActive: false });
  return id;
}

export async function renameProgram(id: string, name: string) {
  await db
    .update(programs)
    .set({ name: name.trim() || "Untitled program", updatedAt: new Date() })
    .where(eq(programs.id, id));
}

/**
 * Clone a program with all its days and prescriptions — the fast way to build a
 * variant (e.g. a 6-day split from the 5-day one) instead of re-entering every
 * day and exercise by hand. The copy starts inactive; activate it separately.
 *
 * Exercises are shared by reference, never cloned: both programs point at the
 * same `exerciseId`, so a lift that appears in both keeps ONE continuous
 * history (progression, PRs and charts are all keyed by exercise).
 */
export async function duplicateProgram(id: string, name?: string) {
  const [source] = await db.select().from(programs).where(eq(programs.id, id));
  if (!source) throw new Error(`Unknown program: ${id}`);

  const days = await db
    .select()
    .from(programDays)
    .where(eq(programDays.programId, id))
    .orderBy(asc(programDays.orderIndex));

  const newProgramId = nanoid();
  await db.insert(programs).values({
    id: newProgramId,
    name: name?.trim() || `${source.name} (copy)`,
    isActive: false,
    catchUpEnabled: source.catchUpEnabled,
    catchUpSize: source.catchUpSize,
  });

  if (days.length === 0) return newProgramId;

  // Map old day id -> new day id so prescriptions can be re-pointed in one pass.
  const newDayIdByOld = new Map(days.map((d) => [d.id, nanoid()]));
  await db.insert(programDays).values(
    days.map((d) => ({
      id: newDayIdByOld.get(d.id)!,
      programId: newProgramId,
      name: d.name,
      dayOfWeek: d.dayOfWeek,
      orderIndex: d.orderIndex,
    }))
  );

  // Bulk-copy prescriptions preserving orderIndex — going through
  // addExerciseToDay would recompute the index per row (a query each, and the
  // source ordering would be lost on days whose indices aren't contiguous).
  const prescriptions = await db
    .select()
    .from(programDayExercises)
    .where(inArray(programDayExercises.dayId, [...newDayIdByOld.keys()]));

  if (prescriptions.length > 0) {
    await db.insert(programDayExercises).values(
      prescriptions.map((p) => ({
        id: nanoid(),
        dayId: newDayIdByOld.get(p.dayId)!,
        exerciseId: p.exerciseId,
        orderIndex: p.orderIndex,
        targetSets: p.targetSets,
        repMin: p.repMin,
        repMax: p.repMax,
        isExtra: p.isExtra,
      }))
    );
  }

  return newProgramId;
}

export async function archiveProgram(id: string) {
  // Archiving the active plan leaves no plan days, which would make a complete
  // round read as open again: persist the move to the next round first.
  await ensureRoundCurrent();
  await db
    .update(programs)
    .set({ isActive: false, archivedAt: new Date(), updatedAt: new Date() })
    .where(eq(programs.id, id));
}

export async function restoreProgram(id: string) {
  await db
    .update(programs)
    .set({ archivedAt: null, updatedAt: new Date() })
    .where(eq(programs.id, id));
}

/**
 * Make one program the single active program (deactivates and un-archives it).
 * The round is measured against the active plan's days, so a complete round
 * is moved on first; otherwise the new plan's undone days would reopen it.
 */
export async function setActiveProgram(id: string) {
  await ensureRoundCurrent();
  await db.update(programs).set({ isActive: false });
  await db
    .update(programs)
    .set({ isActive: true, archivedAt: null, updatedAt: new Date() })
    .where(eq(programs.id, id));
}

// --- Bodyweight ---

export async function logBodyweight(input: {
  weightKg: number;
  measuredAt?: Date;
}) {
  const id = nanoid();
  await db.insert(bodyweightLogs).values({
    id,
    weightKg: input.weightKg,
    ...(input.measuredAt ? { measuredAt: input.measuredAt } : {}),
  });
  return id;
}

export async function deleteBodyweight(id: string) {
  await db.delete(bodyweightLogs).where(eq(bodyweightLogs.id, id));
}

// --- Coach provider settings (saved in the key/value settings table) ---

export async function saveCoachSettings(input: {
  provider: string;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
}) {
  await setSetting("coachProvider", input.provider.trim());
  await setSetting("coachModel", input.model?.trim() ?? "");
  await setSetting("coachBaseUrl", input.baseUrl?.trim() ?? "");
  // Only overwrite the saved key when a new one is supplied (blank = keep existing).
  if (input.apiKey && input.apiKey.trim()) {
    await setSetting("coachApiKey", input.apiKey.trim());
  }
}

/** Disconnect: clear all DB coach settings so resolution falls back to env. */
export async function clearCoachSettings() {
  await setSetting("coachProvider", "");
  await setSetting("coachModel", "");
  await setSetting("coachBaseUrl", "");
  await setSetting("coachApiKey", "");
}

// --- Nutrition config (saved in the key/value settings table) ---

export async function saveNutritionConfig(input: {
  activity: string;
  goal: string;
  /** Empty/zero clears the override so targets fall back to auto. */
  calorieOverride?: string | number | null;
  proteinOverride?: string | number | null;
  preferences?: string | null;
}) {
  const num = (v: string | number | null | undefined): string => {
    const n = typeof v === "string" ? Number(v) : v ?? 0;
    return Number.isFinite(n) && (n as number) > 0 ? String(Math.round(n as number)) : "";
  };
  await setSetting("nutritionActivity", input.activity.trim());
  await setSetting("nutritionGoal", input.goal.trim());
  await setSetting("nutritionCalorieOverride", num(input.calorieOverride));
  await setSetting("nutritionProteinOverride", num(input.proteinOverride));
  await setSetting("nutritionPreferences", input.preferences?.trim() ?? "");
}

// --- Progress photos (metadata; bytes are written to disk separately) ---

export async function createProgressPhoto(input: {
  id: string;
  mimeType: string;
  takenAt?: Date;
  note?: string | null;
}) {
  await db.insert(progressPhotos).values({
    id: input.id,
    mimeType: input.mimeType,
    note: input.note?.trim() || null,
    ...(input.takenAt ? { takenAt: input.takenAt } : {}),
  });
}

export async function deleteProgressPhoto(id: string) {
  await db.delete(progressPhotos).where(eq(progressPhotos.id, id));
}
