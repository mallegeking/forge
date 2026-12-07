// Catch-up rules. Each plan day lists musts and extras; what was skipped on
// the days done this round are leftovers, and the round ends with a catch-up
// session built from them, favouring skipped musts and the muscles furthest
// behind their planned work.
//
// Pure functions over plain data, like rotation.ts: the server loads the
// listings, the round's logged work and the exercises' tags and passes them
// in. Nothing here touches the database.

import { MUSCLES, PRIMARY_CREDIT, SECONDARY_CREDIT, type Muscle } from "./muscles";
import type { ExerciseType } from "./progression";
import { nextUp, type RoundDay } from "./rotation";

/** Reserved plan-day id that catch-up sessions are stamped with. */
export const CATCHUP_DAY_ID = "__catchup_day__";
export const DEFAULT_CATCHUP_SIZE = 6;
export const MIN_CATCHUP_SIZE = 1;
export const MAX_CATCHUP_SIZE = 12;

/** The plan's catch-up size: the default when unset, clamped to 1–12. */
export function catchUpSizeOf(stored: number | null): number {
  if (stored === null || !Number.isFinite(stored)) return DEFAULT_CATCHUP_SIZE;
  return Math.min(MAX_CATCHUP_SIZE, Math.max(MIN_CATCHUP_SIZE, Math.round(stored)));
}

/** One prescription of the active plan. */
export type PlanListing = {
  dayId: string;
  dayOrder: number;
  exerciseId: string;
  orderIndex: number;
  targetSets: number;
  repMin: number;
  repMax: number;
  isExtra: boolean;
};

export type ExerciseInfo = {
  type: ExerciseType;
  primaryMuscle: Muscle | null;
  secondaryMuscles: Muscle[];
};

/** Sets of one exercise logged in one session of the round. */
export type RoundWork = {
  sessionId: string;
  dayId: string;
  exerciseId: string;
  sets: number;
};

/**
 * What was skipped this round. Each listing on a done day is owed once; each
 * session that logged at least one set of an exercise pays once. A session
 * of day D pays D's own listing first; every other payment (Freestyle,
 * another day, a second session of D) pays the exercise's remaining owed
 * listings in plan order. Catch-up sessions pay nothing: their list is frozen
 * when they start, and catch-up settles by completing its session. Unpaid
 * listings return in plan order. The result does not depend on the order of
 * `work`.
 */
export function leftovers(input: {
  listings: PlanListing[];
  doneDayIds: Set<string>;
  work: RoundWork[];
}): PlanListing[] {
  const owed = byPlanOrder(input.listings.filter((l) => input.doneDayIds.has(l.dayId)));
  const paid = new Set<PlanListing>();
  const unpaidOf = (exerciseId: string) =>
    owed.filter((l) => l.exerciseId === exerciseId && !paid.has(l));

  const payments = countedWork(input.work).filter((w) => w.sets >= 1);
  const general: RoundWork[] = [];
  // Own-day payments first, so a general payment never takes a listing that
  // the day's own session would have paid.
  for (const w of payments) {
    const own = unpaidOf(w.exerciseId).find((l) => l.dayId === w.dayId);
    if (own) paid.add(own);
    else general.push(w);
  }
  for (const w of general) {
    const first = unpaidOf(w.exerciseId)[0];
    if (first) paid.add(first);
  }
  return owed.filter((l) => !paid.has(l));
}

/** Done and planned set credit per muscle; every muscle is present. */
export type MuscleTally = Map<Muscle, { done: number; planned: number }>;

/**
 * `done` credits every work row except catch-up sessions' (see leftovers),
 * `planned` every listing at its target sets (done days or not, musts and
 * extras alike): 1 per set to the exercise's primary muscle, 0.5 per set to
 * each secondary. Untagged exercises and exercises missing from `exercises`
 * add nothing.
 */
export function muscleTally(input: {
  listings: PlanListing[];
  work: RoundWork[];
  exercises: Map<string, ExerciseInfo>;
}): MuscleTally {
  const tally: MuscleTally = new Map(MUSCLES.map((m) => [m, { done: 0, planned: 0 }]));
  for (const w of countedWork(input.work)) {
    credit(tally, input.exercises.get(w.exerciseId), w.sets, "done");
  }
  for (const l of input.listings) {
    credit(tally, input.exercises.get(l.exerciseId), l.targetSets, "planned");
  }
  return tally;
}

export type CatchUpPick = PlanListing & {
  isMust: boolean;
  /**
   * The primary muscle's done and planned sets in the tally passed in (work
   * actually done, not counting earlier picks); null for untagged.
   */
  reason: { muscle: Muscle; done: number; planned: number } | null;
};

/**
 * The catch-up suggestion, at most `size` exercises. Musts before extras; an
 * extra is left out when its primary muscle already reached its planned work
 * in `tally`. Within each group, repeatedly takes the candidate whose primary
 * muscle has the lowest done-to-planned ratio in a running copy of the tally
 * (ties and untagged candidates in plan order, untagged after tagged), then
 * credits the pick's target sets before the next choice. The running copy is
 * for ranking only: a pick's reason shows its primary muscle as it stands in
 * `tally`, the sets actually done. An exercise is picked at most once.
 * Returned compounds first, then isolations, each in pick order. `tally` is
 * not changed.
 */
export function suggestCatchUp(input: {
  leftovers: PlanListing[];
  tally: MuscleTally;
  exercises: Map<string, ExerciseInfo>;
  size: number;
}): CatchUpPick[] {
  const { tally, exercises, size } = input;
  // Missing from the map: treated as an untagged isolation.
  const infoOf = (l: PlanListing): ExerciseInfo =>
    exercises.get(l.exerciseId) ?? { type: "isolation", primaryMuscle: null, secondaryMuscles: [] };

  const running: MuscleTally = new Map(
    [...tally].map(([m, v]) => [m, { done: v.done, planned: v.planned }])
  );
  const ordered = byPlanOrder(input.leftovers);
  const musts = ordered.filter((l) => !l.isExtra);
  const extras = ordered.filter((l) => {
    if (!l.isExtra) return false;
    const primary = infoOf(l).primaryMuscle;
    const t = primary ? tally.get(primary) : undefined;
    return !(t && t.planned > 0 && t.done >= t.planned);
  });

  const picks: CatchUpPick[] = [];
  const pickedIds = new Set<string>();
  for (const group of [musts, extras]) {
    let pool = group;
    while (picks.length < size) {
      pool = pool.filter((l) => !pickedIds.has(l.exerciseId));
      if (pool.length === 0) break;
      // Strict `<` keeps the earliest in plan order on a tie.
      let best = pool[0];
      for (const l of pool.slice(1)) {
        if (rank(infoOf(l), running) < rank(infoOf(best), running)) best = l;
      }
      const info = infoOf(best);
      const t = info.primaryMuscle ? tally.get(info.primaryMuscle) : undefined;
      picks.push({
        ...best,
        isMust: !best.isExtra,
        reason: info.primaryMuscle && t
          ? { muscle: info.primaryMuscle, done: t.done, planned: t.planned }
          : null,
      });
      pickedIds.add(best.exerciseId);
      credit(running, info, best.targetSets, "done");
    }
  }

  const isCompound = (p: CatchUpPick) => infoOf(p).type === "compound";
  return [...picks.filter(isCompound), ...picks.filter((p) => !isCompound(p))];
}

export type CatchUpStatus = "off" | "open" | "next" | "done" | "skipped" | "empty";

/**
 * Where the round's catch-up stands. Off when disabled, in a deload round or
 * without plan days; then done (its session is done, even early), skipped,
 * open (plan days remain), empty (nothing to suggest), otherwise next.
 */
export function catchUpStatus(input: {
  enabled: boolean;
  isDeload: boolean;
  dayCount: number;
  allDaysDone: boolean;
  sessionDone: boolean;
  skipped: boolean;
  suggestionCount: number;
}): CatchUpStatus {
  if (!input.enabled || input.isDeload || input.dayCount === 0) return "off";
  if (input.sessionDone) return "done";
  if (input.skipped) return "skipped";
  if (!input.allDaysDone) return "open";
  if (input.suggestionCount === 0) return "empty";
  return "next";
}

/** A settled catch-up no longer holds the round open. */
export function isCatchUpSettled(status: CatchUpStatus): boolean {
  return status === "off" || status === "done" || status === "skipped" || status === "empty";
}

export type RoundProgress = {
  done: number;
  total: number;
  next: { kind: "day"; id: string } | { kind: "catchUp" } | null;
};

/**
 * Round progress with catch-up as one more step when it is open, next or
 * done. A complete round points at the plan's first day.
 */
export function roundProgress(input: {
  days: RoundDay[];
  doneDayIds: Set<string>;
  complete: boolean;
  catchUp: CatchUpStatus;
}): RoundProgress {
  const { days, doneDayIds, complete, catchUp } = input;
  const shown = catchUp === "open" || catchUp === "next" || catchUp === "done";
  const doneDays = days.filter((d) => doneDayIds.has(d.id)).length;
  const done = doneDays + (catchUp === "done" ? 1 : 0);
  const total = days.length + (shown ? 1 : 0);

  const day = complete ? nextUp(days, new Set()) : nextUp(days, doneDayIds);
  let next: RoundProgress["next"] = null;
  if (day) next = { kind: "day", id: day.id };
  else if (!complete && catchUp === "next") next = { kind: "catchUp" };
  return { done, total, next };
}

/** Work that counts towards the round's leftovers and tally: not catch-up's. */
function countedWork(work: RoundWork[]): RoundWork[] {
  return work.filter((w) => w.dayId !== CATCHUP_DAY_ID);
}

function byPlanOrder<T extends PlanListing>(listings: T[]): T[] {
  return [...listings].sort((a, b) => a.dayOrder - b.dayOrder || a.orderIndex - b.orderIndex);
}

/**
 * Sort key: the primary muscle's done-to-planned ratio. A muscle with nothing
 * planned has no ratio and ranks after every planned one; untagged ranks last.
 */
function rank(info: ExerciseInfo, tally: MuscleTally): number {
  if (!info.primaryMuscle) return Number.MAX_VALUE;
  const t = tally.get(info.primaryMuscle);
  if (!t || t.planned === 0) return Number.MAX_VALUE / 2;
  return t.done / t.planned;
}

function credit(
  tally: MuscleTally,
  info: ExerciseInfo | undefined,
  sets: number,
  field: "done" | "planned"
): void {
  if (!info?.primaryMuscle) return;
  tally.get(info.primaryMuscle)![field] += sets * PRIMARY_CREDIT;
  for (const m of info.secondaryMuscles) tally.get(m)![field] += sets * SECONDARY_CREDIT;
}
