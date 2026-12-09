// Rotation rules for the training plan. The plan's days run in a fixed order
// regardless of the calendar: the app shows the next day not yet done in the
// current round, a round ends once every day is done and its catch-up is
// settled (catchup.ts), and every fourth round is a deload. Rest weekdays block starting a new session, nothing more.
//
// These are pure functions over plain data so they can be unit tested and
// shared by the home screen, session creation and the AI coach without
// touching the database.

export type RoundDay = { id: string; orderIndex: number };

export type RoundSession = {
  dayId: string;
  performedAt: Date;
  completedAt: Date | null;
  /** Logged sets in the session. */
  setCount: number;
  isDeload: boolean;
};

export type ResolvedRound = {
  /** Identity: the round a session started now belongs to. */
  round: number;
  /** `round - base`; what the athlete sees. */
  displayRound: number;
  doneDayIds: Set<string>;
  nextDay: RoundDay | null;
  isDeload: boolean;
  /** A deload session already exists in this round. */
  deloadStarted: boolean;
  /** The stored round was complete, so `round` is the stored round + 1. */
  advanced: boolean;
  /** Every plan day of the reported round is done (it waits on catch-up). */
  allDaysDone: boolean;
};

/**
 * A session counts as done only with at least one logged set: at once when it
 * is finished, or — for a forgotten finish — once its local calendar day has
 * passed. A session with no logged sets never counts, finished or not.
 */
export function isSessionDone(s: RoundSession, now: Date): boolean {
  if (s.setCount < 1) return false;
  if (s.completedAt) return true;
  return startOfDay(s.performedAt) < startOfDay(now);
}

/** Ids of `days` with at least one done session; foreign day ids are ignored. */
export function doneDayIds(
  days: RoundDay[],
  sessions: RoundSession[],
  now: Date
): Set<string> {
  const planIds = new Set(days.map((d) => d.id));
  const done = new Set<string>();
  for (const s of sessions) {
    if (planIds.has(s.dayId) && isSessionDone(s, now)) done.add(s.dayId);
  }
  return done;
}

/**
 * The first day in plan order not yet done this round. A day done out of
 * order leaves the skipped one next. Null when every day is done or the plan
 * is empty.
 */
export function nextUp(days: RoundDay[], done: Set<string>): RoundDay | null {
  return byOrder(days).find((d) => !done.has(d.id)) ?? null;
}

/** A round is complete when the plan has days and every one is done. */
export function isRoundComplete(days: RoundDay[], done: Set<string>): boolean {
  return days.length > 0 && days.every((d) => done.has(d.id));
}

/** Deload cadence: every 4th displayed round. */
export function isDeloadRound(displayRound: number): boolean {
  return displayRound > 0 && displayRound % 4 === 0;
}

/**
 * Whether identity round `round` is a deload: on the cadence counted from
 * `base`, unless the athlete postponed the deload of exactly that round.
 */
export function isDeloadFor(
  round: number,
  base: number,
  postponedRound: string | null
): boolean {
  return isDeloadRound(round - base) && postponedRound !== String(round);
}

/**
 * Where the athlete stands in the rotation. The stored round only moves on
 * when a new session is started: if every day of the stored round is done,
 * and its catch-up is settled, this reports the next round (empty, starting
 * at the first day) and flags `advanced` so the caller can persist it.
 * Otherwise it describes the stored round as it is; with every day done but
 * catch-up unsettled, `allDaysDone` is set and `nextDay` is null.
 *
 * A postponed ("skipped") deload records the identity round the athlete opted
 * out of; cadence resumes on the next multiple of 4.
 *
 * @param input.sessions Sessions stamped with `storedRound`.
 * @param input.base Display offset set by a reset; `displayRound = round - base`.
 * @param input.catchUpSettled Whether the stored round's catch-up is settled
 *   (see isCatchUpSettled in catchup.ts); defaults to true.
 */
export function resolveRound(input: {
  storedRound: number;
  base: number;
  days: RoundDay[];
  sessions: RoundSession[];
  postponedRound: string | null;
  now: Date;
  catchUpSettled?: boolean;
}): ResolvedRound {
  const { storedRound, base, days, sessions, postponedRound, now } = input;
  const done = doneDayIds(days, sessions, now);
  const allDone = isRoundComplete(days, done);
  const advanced = allDone && (input.catchUpSettled ?? true);
  const round = advanced ? storedRound + 1 : storedRound;
  const displayRound = round - base;
  const doneIds = advanced ? new Set<string>() : done;
  return {
    round,
    displayRound,
    doneDayIds: doneIds,
    nextDay: nextUp(days, doneIds),
    isDeload: isDeloadFor(round, base, postponedRound),
    deloadStarted: !advanced && sessions.some((s) => s.isDeload),
    advanced,
    allDaysDone: !advanced && allDone,
  };
}

/**
 * The round a session shows: its identity round minus the display base. Null
 * for a session from before rounds existed (no round) or from before a reset
 * (below 1).
 */
export function displayRoundOf(
  roundNumber: number | null,
  base: number
): number | null {
  if (roundNumber === null) return null;
  const display = roundNumber - base;
  return display >= 1 ? display : null;
}

/**
 * Plan progress and the next day as they read once `session` is finished, for
 * the finish receipt. Finished with at least one set, the session's day counts
 * as done; counting by day id keeps a re-done day from adding one. When that
 * completes the round, the next day is the plan's first. Finished with no
 * sets, it counts for nothing (see isSessionDone) and the round state is taken
 * as is.
 *
 * A freestyle session, a session of another plan or of an older round
 * completes no day of the current round, so the round state is taken as is.
 * One exception: when the stored round is complete but not yet advanced, the
 * round state already describes the next round; a plan session of the stored
 * round then reads its own round as complete (complete without it, so whatever
 * its set count).
 *
 * @param input.round, input.doneDayIds From the current round state.
 * @param input.storedRound The round persisted in settings.
 * @param input.session.setCount Sets logged in the session when it finishes.
 */
export function progressAfterSession(input: {
  days: RoundDay[];
  round: number;
  doneDayIds: Set<string>;
  storedRound: number;
  session: {
    dayId: string;
    roundNumber: number | null;
    isFreestyle: boolean;
    setCount: number;
  };
}): { doneCount: number; next: RoundDay | null } {
  const { days, round, doneDayIds, storedRound, session } = input;
  let done = doneDayIds;
  if (
    !session.isFreestyle &&
    session.roundNumber === round &&
    session.setCount >= 1
  ) {
    done = new Set(doneDayIds).add(session.dayId);
  } else if (
    !session.isFreestyle &&
    session.roundNumber === storedRound &&
    round > storedRound
  ) {
    done = new Set(days.map((d) => d.id));
  }
  const doneCount = days.filter((d) => done.has(d.id)).length;
  const next = nextUp(days, done) ?? byOrder(days)[0] ?? null;
  return { doneCount, next };
}

/**
 * Rest weekdays from the stored setting: comma-separated ISO weekdays. An
 * unset value defaults to Sunday; an empty value means no rest days. Anything
 * that is not an integer 1–7 is dropped.
 */
export function parseRestWeekdays(value: string | null): Set<number> {
  if (value === null) return new Set([7]);
  const rest = new Set<number>();
  for (const part of value.split(",")) {
    const n = Number(part.trim());
    if (part.trim() !== "" && Number.isInteger(n) && n >= 1 && n <= 7) {
      rest.add(n);
    }
  }
  return rest;
}

/**
 * The stored form of a rest-weekday selection: integers 1–7, sorted and
 * de-duplicated, joined by ",". Anything else is dropped; none stores "".
 */
export function formatRestWeekdays(weekdays: number[]): string {
  const valid = weekdays.filter((n) => Number.isInteger(n) && n >= 1 && n <= 7);
  return [...new Set(valid)].sort((a, b) => a - b).join(",");
}

export function isRestDay(weekday: number, rest: Set<number>): boolean {
  return rest.has(weekday);
}

/**
 * A rest day only blocks creating a new session: a session already open can
 * always be resumed and finished.
 */
export function mayStartSession(
  isRest: boolean,
  hasResumableSession: boolean
): boolean {
  return !isRest || hasResumableSession;
}

type WeekdayDay = { id: string; dayOfWeek: number; orderIndex: number };

/**
 * Plan order derived from the old weekday layout: by weekday, ties broken by
 * the previous order, renumbered from 0. Days without a weekday (0, added in
 * the new editor) come after the weekday days, in their previous order.
 */
export function resequenceByWeekday(
  days: WeekdayDay[]
): { id: string; orderIndex: number }[] {
  const slot = (d: WeekdayDay) =>
    d.dayOfWeek >= 1 && d.dayOfWeek <= 7 ? d.dayOfWeek : 8;
  return [...days]
    .sort((a, b) => slot(a) - slot(b) || a.orderIndex - b.orderIndex)
    .map((d, i) => ({ id: d.id, orderIndex: i }));
}

/**
 * One plan's cutover: its new day order, and whether the order of its days
 * changes. Renumbering alone (a gap left by a removed day) is no change.
 */
export function cutoverPlanOrder(days: WeekdayDay[]): {
  order: { id: string; orderIndex: number }[];
  changed: boolean;
} {
  const order = resequenceByWeekday(days);
  const before = [...days].sort((a, b) => a.orderIndex - b.orderIndex);
  const changed = order.some((d, i) => d.id !== before[i].id);
  return { order, changed };
}

/**
 * Whether the cutover may run, and the round it sets: the current training
 * week. Refused when the database has already been used in rounds in a way
 * the cutover would undo: the round counter was restarted ("Restart at round
 * 1" leaves a base other than 0), or it is already past the training week
 * (setting it back would reuse round numbers that sessions carry).
 *
 * @param input.currentRound, input.roundBase Stored settings; null when unset.
 * @param input.week The training week the cutover would make the round.
 */
export function cutoverDecision(input: {
  currentRound: string | null;
  roundBase: string | null;
  week: number;
}): { ok: true; round: number } | { ok: false; reason: string } {
  const { currentRound, roundBase, week } = input;
  if (roundBase !== null && Number(roundBase) !== 0) {
    return {
      ok: false,
      reason: `the round counter was restarted ("Restart at round 1"; roundBase is ${roundBase}).`,
    };
  }
  const current = Number(currentRound);
  if (currentRound !== null && Number.isInteger(current) && current > week) {
    return {
      ok: false,
      reason: `the stored round ${current} is already past training week ${week}.`,
    };
  }
  return { ok: true, round: week };
}

/** Whole local calendar days from `earlier` to `now`, ignoring time of day. */
export function daysBetween(earlier: Date, now: Date): number {
  const msPerDay = 24 * 60 * 60 * 1000;
  // Rounded, so a DST shift inside the span doesn't lose or add a day.
  return Math.round((startOfDay(now) - startOfDay(earlier)) / msPerDay);
}

/** ISO weekday for a date: 1 = Monday ... 7 = Sunday. */
export function isoWeekday(date = new Date()): number {
  return ((date.getDay() + 6) % 7) + 1;
}

/** Monday 00:00 local time of `date`'s ISO week (the app's calendar week). */
export function startOfIsoWeek(date: Date): Date {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() - (isoWeekday(date) - 1)
  );
}

function byOrder(days: RoundDay[]): RoundDay[] {
  return [...days].sort((a, b) => a.orderIndex - b.orderIndex);
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}
