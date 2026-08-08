// Freestyle sessions: workouts logged off-plan — training with a friend,
// picking machines as you go — so the work still counts instead of vanishing.
//
// `workout_sessions.programId` / `dayId` are NOT NULL, and dropping a NOT NULL
// in SQLite means rebuilding the table (the exact operation that risks the
// data in local.db). So instead of a nullable day, freestyle sessions hang off
// a RESERVED program + day with fixed ids. They're never shown as a plan: the
// program switcher and the program page filter this id out.
//
// What makes this work at all: `set_logs` is keyed by (sessionId, exerciseId),
// never by prescription — so any exercise can be logged in any session. A
// freestyle session's exercise list is therefore derived from what was actually
// logged (see getSessionView), not from the reserved day's prescriptions, which
// stay empty forever.

/** Reserved ids — stable, so the rows are found (never duplicated) on restart. */
export const FREESTYLE_PROGRAM_ID = "__freestyle_program__";
export const FREESTYLE_DAY_ID = "__freestyle_day__";

/** Display name of the reserved program; the UI labels sessions from i18n. */
export const FREESTYLE_PROGRAM_NAME = "Freestyle";

/** Is this session an off-plan freestyle one? */
export function isFreestyleProgram(programId: string): boolean {
  return programId === FREESTYLE_PROGRAM_ID;
}

/**
 * Default prescription for an exercise logged off-plan. Freestyle has no
 * prescribed volume, so `targetSets` is treated as "however many you did" by
 * the session UI — the rep range only shapes the progression flags, and the
 * 8–12 default matches the picker's default for a newly added exercise.
 */
export const FREESTYLE_RX = { targetSets: 3, repMin: 8, repMax: 12 };
