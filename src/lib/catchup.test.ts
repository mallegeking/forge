import { describe, it, expect } from "vitest";
import {
  CATCHUP_DAY_ID, catchUpSizeOf, leftovers, muscleTally, suggestCatchUp,
  catchUpStatus, isCatchUpSettled, roundProgress,
  type PlanListing, type ExerciseInfo, type RoundWork, type MuscleTally, type CatchUpStatus,
} from "./catchup";
import type { Muscle } from "./muscles";

const listing = (over: Partial<PlanListing> & Pick<PlanListing, "dayId" | "exerciseId">): PlanListing => ({
  dayOrder: 0, orderIndex: 0, targetSets: 3, repMin: 8, repMax: 12, isExtra: false, ...over,
});
const work = (sessionId: string, dayId: string, exerciseId: string, sets = 3): RoundWork => ({
  sessionId, dayId, exerciseId, sets,
});
const info = (
  primaryMuscle: Muscle | null,
  secondaryMuscles: Muscle[] = [],
  type: ExerciseInfo["type"] = "isolation",
): ExerciseInfo => ({ type, primaryMuscle, secondaryMuscles });

/** A tally with every muscle at zero, then the given entries. */
const tallyOf = (entries: Partial<Record<Muscle, { done: number; planned: number }>>): MuscleTally => {
  const t = muscleTally({ listings: [], work: [], exercises: new Map() });
  for (const [m, v] of Object.entries(entries)) t.set(m as Muscle, { ...v });
  return t;
};

describe("catchUpSizeOf", () => {
  it("defaults to 6 when unset", () => {
    expect(catchUpSizeOf(null)).toBe(6);
  });
  it("keeps a stored size in range", () => {
    expect(catchUpSizeOf(4)).toBe(4);
    expect(catchUpSizeOf(1)).toBe(1);
    expect(catchUpSizeOf(12)).toBe(12);
  });
  it("clamps to 1–12", () => {
    expect(catchUpSizeOf(0)).toBe(1);
    expect(catchUpSizeOf(-3)).toBe(1);
    expect(catchUpSizeOf(13)).toBe(12);
  });
});

describe("leftovers", () => {
  const pushPress = listing({ dayId: "push", dayOrder: 0, exerciseId: "press", targetSets: 4, repMin: 8, repMax: 10 });
  const armsPress = listing({ dayId: "arms", dayOrder: 4, exerciseId: "press", targetSets: 3, repMin: 10, repMax: 12 });
  const listings = [armsPress, pushPress];
  const bothDone = new Set(["push", "arms"]);

  describe("two days", () => {
    it("sets only in the Push session leave the Arms listing", () => {
      expect(leftovers({ listings, doneDayIds: bothDone, work: [work("s1", "push", "press")] })).toEqual([armsPress]);
    });
    it("sets only in the Arms session leave the Push listing", () => {
      expect(leftovers({ listings, doneDayIds: bothDone, work: [work("s2", "arms", "press")] })).toEqual([pushPress]);
    });
    it("sets only in a Freestyle session leave the Arms listing", () => {
      expect(leftovers({ listings, doneDayIds: bothDone, work: [work("f", "freestyle", "press")] })).toEqual([armsPress]);
    });
    it("sets in both sessions leave none", () => {
      const w = [work("s2", "arms", "press"), work("s1", "push", "press")];
      expect(leftovers({ listings, doneDayIds: bothDone, work: w })).toEqual([]);
    });
  });

  it("a listing on a day not done never appears", () => {
    expect(leftovers({ listings, doneDayIds: new Set(["push"]), work: [] })).toEqual([pushPress]);
    expect(leftovers({ listings, doneDayIds: new Set(["arms"]), work: [work("s1", "push", "press")] })).toEqual([]);
  });

  it("a row with no sets is no payment", () => {
    expect(leftovers({ listings, doneDayIds: bothDone, work: [work("s1", "push", "press", 0)] })).toEqual([pushPress, armsPress]);
  });

  it("returns what stays unpaid in plan order", () => {
    const a = listing({ dayId: "d1", dayOrder: 1, orderIndex: 2, exerciseId: "a" });
    const b = listing({ dayId: "d1", dayOrder: 1, orderIndex: 0, exerciseId: "b" });
    const c = listing({ dayId: "d0", dayOrder: 0, orderIndex: 5, exerciseId: "c" });
    expect(leftovers({ listings: [a, b, c], doneDayIds: new Set(["d0", "d1"]), work: [] })).toEqual([c, b, a]);
  });

  it("a second session of the same day pays the remaining listings in plan order", () => {
    // Push done twice: the first session pays Push, the second pays Arms.
    const w = [work("s1", "push", "press"), work("s3", "push", "press")];
    expect(leftovers({ listings, doneDayIds: bothDone, work: w })).toEqual([]);
  });

  it("a catch-up session pays nothing: its list stays frozen while sets are logged", () => {
    const w = [work("c", CATCHUP_DAY_ID, "press")];
    expect(leftovers({ listings, doneDayIds: bothDone, work: w })).toEqual([pushPress, armsPress]);
  });

  it("the same row on a Freestyle or another day pays the earliest owed listing", () => {
    expect(leftovers({ listings, doneDayIds: bothDone, work: [work("f", "freestyle", "press")] })).toEqual([armsPress]);
    expect(leftovers({ listings, doneDayIds: bothDone, work: [work("o", "legs", "press")] })).toEqual([armsPress]);
  });

  it("does not depend on the order of the work rows", () => {
    // Freestyle first would pay Push if taken in order; Push's own session pays Push.
    const w = [work("f", "freestyle", "press"), work("s1", "push", "press")];
    expect(leftovers({ listings, doneDayIds: bothDone, work: w })).toEqual([]);
    const onlyOwnFirst = [work("f", "freestyle", "press"), work("s2", "arms", "press")];
    expect(leftovers({ listings, doneDayIds: bothDone, work: onlyOwnFirst })).toEqual([]);
  });

  it("payments for one exercise do not pay another", () => {
    expect(leftovers({ listings, doneDayIds: bothDone, work: [work("s1", "push", "other")] })).toEqual([pushPress, armsPress]);
  });
});

describe("muscleTally", () => {
  const exercises = new Map<string, ExerciseInfo>([
    ["bench", info("chest", ["triceps", "front_delts"], "compound")],
    ["curl", info("biceps")],
    ["mystery", info(null)],
  ]);

  it("has every muscle, at zero without data", () => {
    const t = muscleTally({ listings: [], work: [], exercises });
    expect(t.size).toBe(16);
    expect(t.get("calves")).toEqual({ done: 0, planned: 0 });
  });

  it("counts done sets 1 to the primary and 0.5 to each secondary", () => {
    const t = muscleTally({ listings: [], work: [work("s", "push", "bench", 3), work("f", "free", "bench", 2)], exercises });
    expect(t.get("chest")).toEqual({ done: 5, planned: 0 });
    expect(t.get("triceps")).toEqual({ done: 2.5, planned: 0 });
    expect(t.get("front_delts")).toEqual({ done: 2.5, planned: 0 });
  });

  it("counts planned sets over every listing, done days or not, musts and extras alike", () => {
    const t = muscleTally({
      listings: [
        listing({ dayId: "push", exerciseId: "bench", targetSets: 4 }),
        listing({ dayId: "arms", exerciseId: "bench", targetSets: 3, isExtra: true }),
        listing({ dayId: "arms", exerciseId: "curl", targetSets: 3 }),
      ],
      work: [],
      exercises,
    });
    expect(t.get("chest")).toEqual({ done: 0, planned: 7 });
    expect(t.get("triceps")).toEqual({ done: 0, planned: 3.5 });
    expect(t.get("biceps")).toEqual({ done: 0, planned: 3 });
  });

  it("gives no done credit for work in a catch-up session", () => {
    const t = muscleTally({ listings: [], work: [work("c", CATCHUP_DAY_ID, "bench", 3)], exercises });
    expect(t.get("chest")).toEqual({ done: 0, planned: 0 });
    expect(t.get("triceps")).toEqual({ done: 0, planned: 0 });
    const both = muscleTally({ listings: [], work: [work("c", CATCHUP_DAY_ID, "bench", 3), work("f", "free", "bench", 2)], exercises });
    expect(both.get("chest")).toEqual({ done: 2, planned: 0 });
  });

  it("untagged and unknown exercises add nothing", () => {
    const t = muscleTally({
      listings: [listing({ dayId: "x", exerciseId: "mystery" }), listing({ dayId: "x", exerciseId: "ghost" })],
      work: [work("s", "x", "mystery"), work("s", "x", "ghost")],
      exercises,
    });
    for (const v of t.values()) expect(v).toEqual({ done: 0, planned: 0 });
  });
});

describe("suggestCatchUp", () => {
  it("picks a must before an extra whose muscle is further behind", () => {
    const must = listing({ dayId: "d", exerciseId: "fly", orderIndex: 1 });
    const extra = listing({ dayId: "d", exerciseId: "curl", orderIndex: 0, isExtra: true });
    const exercises = new Map([["fly", info("chest")], ["curl", info("biceps")]]);
    const tally = tallyOf({ chest: { done: 9, planned: 10 }, biceps: { done: 0, planned: 10 } });
    const picks = suggestCatchUp({ leftovers: [extra, must], tally, exercises, size: 6 });
    expect(picks.map((p) => p.exerciseId)).toEqual(["fly", "curl"]);
    expect(picks.map((p) => p.isMust)).toEqual([true, false]);
  });

  it("spreads across muscles: chest, biceps, chest", () => {
    const fly = listing({ dayId: "d", exerciseId: "fly", orderIndex: 0, targetSets: 3 });
    const crossover = listing({ dayId: "d", exerciseId: "crossover", orderIndex: 1, targetSets: 3 });
    const curl = listing({ dayId: "d", exerciseId: "curl", orderIndex: 2, targetSets: 3 });
    const exercises = new Map([["fly", info("chest")], ["crossover", info("chest")], ["curl", info("biceps")]]);
    // Chest slightly behind biceps; one chest pick moves it ahead.
    const tally = tallyOf({ chest: { done: 4, planned: 10 }, biceps: { done: 5, planned: 10 } });
    const picks = suggestCatchUp({ leftovers: [fly, crossover, curl], tally, exercises, size: 6 });
    expect(picks.map((p) => p.exerciseId)).toEqual(["fly", "curl", "crossover"]);
    expect(picks.map((p) => p.reason)).toEqual([
      { muscle: "chest", done: 4, planned: 10 },
      { muscle: "biceps", done: 5, planned: 10 },
      { muscle: "chest", done: 4, planned: 10 },
    ]);
  });

  it("reports the work actually done: picks sharing a primary muscle show the same done", () => {
    const fly = listing({ dayId: "d", exerciseId: "fly", orderIndex: 0, targetSets: 3 });
    const crossover = listing({ dayId: "d", exerciseId: "crossover", orderIndex: 1, targetSets: 3 });
    const exercises = new Map([["fly", info("chest")], ["crossover", info("chest", ["front_delts"])]]);
    const tally = tallyOf({ chest: { done: 6, planned: 13 }, front_delts: { done: 2, planned: 8 } });
    const picks = suggestCatchUp({ leftovers: [fly, crossover], tally, exercises, size: 6 });
    expect(picks.map((p) => p.exerciseId)).toEqual(["fly", "crossover"]);
    expect(picks.map((p) => p.reason)).toEqual([
      { muscle: "chest", done: 6, planned: 13 },
      { muscle: "chest", done: 6, planned: 13 },
    ]);
  });

  it("does not change the tally passed in", () => {
    const fly = listing({ dayId: "d", exerciseId: "fly" });
    const tally = tallyOf({ chest: { done: 4, planned: 10 } });
    suggestCatchUp({ leftovers: [fly], tally, exercises: new Map([["fly", info("chest", ["triceps"])]]), size: 6 });
    expect(tally.get("chest")).toEqual({ done: 4, planned: 10 });
    expect(tally.get("triceps")).toEqual({ done: 0, planned: 0 });
  });

  it("counts a pick's secondaries in the running tally", () => {
    // Bench (chest, triceps secondary) moves triceps from 0.3 to 0.45 of plan,
    // past biceps at 0.4, so curl comes before pushdown.
    const bench = listing({ dayId: "d", exerciseId: "bench", orderIndex: 0, targetSets: 3 });
    const pushdown = listing({ dayId: "d", exerciseId: "pushdown", orderIndex: 1, targetSets: 3 });
    const curl = listing({ dayId: "d", exerciseId: "curl", orderIndex: 2, targetSets: 3 });
    const exercises = new Map([
      ["bench", info("chest", ["triceps"])], ["pushdown", info("triceps")], ["curl", info("biceps")],
    ]);
    const tally = tallyOf({
      chest: { done: 0, planned: 10 }, triceps: { done: 3, planned: 10 }, biceps: { done: 4, planned: 10 },
    });
    const picks = suggestCatchUp({ leftovers: [bench, pushdown, curl], tally, exercises, size: 6 });
    expect(picks.map((p) => p.exerciseId)).toEqual(["bench", "curl", "pushdown"]);
    // The reason shows triceps' true done work, not the bench's suggested sets.
    expect(picks[2].reason).toEqual({ muscle: "triceps", done: 3, planned: 10 });
  });

  it("stops at size", () => {
    const ids = ["a", "b", "c", "d", "e"];
    const left = ids.map((id, i) => listing({ dayId: "d", exerciseId: id, orderIndex: i }));
    const exercises = new Map(ids.map((id) => [id, info("chest")] as const));
    const tally = tallyOf({ chest: { done: 0, planned: 20 } });
    const picks = suggestCatchUp({ leftovers: left, tally, exercises, size: 2 });
    expect(picks.map((p) => p.exerciseId)).toEqual(["a", "b"]);
  });

  it("shares the size cap across musts and extras", () => {
    const must = listing({ dayId: "d", exerciseId: "fly", orderIndex: 0 });
    const extra = listing({ dayId: "d", exerciseId: "curl", orderIndex: 1, isExtra: true });
    const exercises = new Map([["fly", info("chest")], ["curl", info("biceps")]]);
    const tally = tallyOf({ chest: { done: 9, planned: 10 }, biceps: { done: 0, planned: 10 } });
    const picks = suggestCatchUp({ leftovers: [must, extra], tally, exercises, size: 1 });
    expect(picks.map((p) => p.exerciseId)).toEqual(["fly"]);
  });

  it("leaves out an extra whose muscle has reached its plan", () => {
    const must = listing({ dayId: "d", exerciseId: "fly", orderIndex: 0 });
    const extra = listing({ dayId: "d", exerciseId: "curl", orderIndex: 1, isExtra: true });
    const extraOk = listing({ dayId: "d", exerciseId: "raise", orderIndex: 2, isExtra: true });
    const exercises = new Map([["fly", info("chest")], ["curl", info("biceps")], ["raise", info("side_delts")]]);
    const tally = tallyOf({
      chest: { done: 0, planned: 10 }, biceps: { done: 6, planned: 6 }, side_delts: { done: 2, planned: 6 },
    });
    const picks = suggestCatchUp({ leftovers: [must, extra, extraOk], tally, exercises, size: 6 });
    expect(picks.map((p) => p.exerciseId)).toEqual(["fly", "raise"]);
  });

  it("judges an extra by the tally passed in, not the running one", () => {
    // The must pick fills chest in the running tally; the chest extra stays.
    const must = listing({ dayId: "d", exerciseId: "fly", orderIndex: 0, targetSets: 4 });
    const extra = listing({ dayId: "d", exerciseId: "crossover", orderIndex: 1, isExtra: true });
    const exercises = new Map([["fly", info("chest")], ["crossover", info("chest")]]);
    const tally = tallyOf({ chest: { done: 6, planned: 10 } });
    const picks = suggestCatchUp({ leftovers: [must, extra], tally, exercises, size: 6 });
    expect(picks.map((p) => p.exerciseId)).toEqual(["fly", "crossover"]);
  });

  it("untagged: musts in plan order, then extras, every reason null", () => {
    const left = [
      listing({ dayId: "d2", dayOrder: 1, exerciseId: "x1", orderIndex: 0, isExtra: true }),
      listing({ dayId: "d2", dayOrder: 1, exerciseId: "m2", orderIndex: 1 }),
      listing({ dayId: "d1", dayOrder: 0, exerciseId: "x2", orderIndex: 0, isExtra: true }),
      listing({ dayId: "d1", dayOrder: 0, exerciseId: "m1", orderIndex: 1 }),
    ];
    const exercises = new Map(["x1", "m2", "x2", "m1"].map((id) => [id, info(null)] as const));
    const picks = suggestCatchUp({ leftovers: left, tally: tallyOf({}), exercises, size: 6 });
    expect(picks.map((p) => p.exerciseId)).toEqual(["m1", "m2", "x2", "x1"]);
    expect(picks.every((p) => p.reason === null)).toBe(true);
  });

  it("ranks an untagged candidate after every tagged one", () => {
    const untagged = listing({ dayId: "d", exerciseId: "mystery", orderIndex: 0 });
    const tagged = listing({ dayId: "d", exerciseId: "fly", orderIndex: 1 });
    const exercises = new Map([["mystery", info(null)], ["fly", info("chest")]]);
    const tally = tallyOf({ chest: { done: 9, planned: 10 } });
    const picks = suggestCatchUp({ leftovers: [untagged, tagged], tally, exercises, size: 6 });
    expect(picks.map((p) => p.exerciseId)).toEqual(["fly", "mystery"]);
  });

  it("lists an exercise left over on two days once", () => {
    const push = listing({ dayId: "push", dayOrder: 0, exerciseId: "press", targetSets: 4 });
    const arms = listing({ dayId: "arms", dayOrder: 4, exerciseId: "press", targetSets: 3 });
    const curl = listing({ dayId: "arms", dayOrder: 4, orderIndex: 1, exerciseId: "curl" });
    const exercises = new Map([["press", info("front_delts")], ["curl", info("biceps")]]);
    const tally = tallyOf({ front_delts: { done: 0, planned: 20 }, biceps: { done: 5, planned: 10 } });
    const picks = suggestCatchUp({ leftovers: [push, arms, curl], tally, exercises, size: 6 });
    expect(picks.map((p) => [p.dayId, p.exerciseId])).toEqual([["push", "press"], ["arms", "curl"]]);
  });

  it("returns compounds first, then isolations, each in pick order", () => {
    const left = [
      listing({ dayId: "d", exerciseId: "fly", orderIndex: 0 }),
      listing({ dayId: "d", exerciseId: "bench", orderIndex: 1 }),
      listing({ dayId: "d", exerciseId: "curl", orderIndex: 2 }),
      listing({ dayId: "d", exerciseId: "row", orderIndex: 3 }),
    ];
    const exercises = new Map([
      ["fly", info("chest", [], "isolation")], ["bench", info("triceps", [], "compound")],
      ["curl", info("biceps", [], "isolation")], ["row", info("lats", [], "compound")],
    ]);
    // Pick order by ratio: fly (0.1), bench (0.2), curl (0.3), row (0.4).
    const tally = tallyOf({
      chest: { done: 1, planned: 10 }, triceps: { done: 2, planned: 10 },
      biceps: { done: 3, planned: 10 }, lats: { done: 4, planned: 10 },
    });
    const picks = suggestCatchUp({ leftovers: left, tally, exercises, size: 6 });
    expect(picks.map((p) => p.exerciseId)).toEqual(["bench", "row", "fly", "curl"]);
  });

  it("keeps the leftover's prescription", () => {
    const l = listing({ dayId: "d", exerciseId: "fly", targetSets: 4, repMin: 6, repMax: 8 });
    const [pick] = suggestCatchUp({
      leftovers: [l], tally: tallyOf({ chest: { done: 0, planned: 4 } }),
      exercises: new Map([["fly", info("chest")]]), size: 6,
    });
    expect(pick).toMatchObject({ ...l, isMust: true });
  });

  it("catch-up work changes neither the picks nor their reasons", () => {
    const listings = [
      listing({ dayId: "push", dayOrder: 0, orderIndex: 0, exerciseId: "bench", targetSets: 4 }),
      listing({ dayId: "push", dayOrder: 0, orderIndex: 1, exerciseId: "fly", targetSets: 3 }),
      listing({ dayId: "pull", dayOrder: 1, orderIndex: 0, exerciseId: "curl", targetSets: 3, isExtra: true }),
      listing({ dayId: "pull", dayOrder: 1, orderIndex: 1, exerciseId: "row", targetSets: 3 }),
    ];
    const exercises = new Map<string, ExerciseInfo>([
      ["bench", info("chest", ["triceps"], "compound")],
      ["fly", info("chest")],
      ["curl", info("biceps")],
      ["row", info("upper_back", ["biceps"], "compound")],
    ]);
    const doneDayIds = new Set(["push", "pull"]);
    const roundWork = [work("s1", "push", "bench"), work("s2", "pull", "row")];
    const suggest = (w: RoundWork[]) =>
      suggestCatchUp({
        leftovers: leftovers({ listings, doneDayIds, work: w }),
        tally: muscleTally({ listings, work: w, exercises }),
        exercises,
        size: 6,
      });
    const before = suggest(roundWork);
    expect(before.map((p) => p.exerciseId)).toEqual(["fly", "curl"]);
    const withCatchUp = suggest([
      ...roundWork,
      work("c", CATCHUP_DAY_ID, "fly", 3),
      work("c", CATCHUP_DAY_ID, "curl", 3),
    ]);
    expect(withCatchUp).toEqual(before);
  });

  it("no leftovers give no suggestion", () => {
    expect(suggestCatchUp({ leftovers: [], tally: tallyOf({}), exercises: new Map(), size: 6 })).toEqual([]);
  });
});

describe("catchUpStatus", () => {
  const base = {
    enabled: true, isDeload: false, dayCount: 5, allDaysDone: true,
    sessionDone: false, skipped: false, suggestionCount: 3,
  };
  it("off when disabled", () => {
    expect(catchUpStatus({ ...base, enabled: false })).toBe("off");
  });
  it("off in a deload round", () => {
    expect(catchUpStatus({ ...base, isDeload: true, sessionDone: true })).toBe("off");
  });
  it("off without plan days", () => {
    expect(catchUpStatus({ ...base, dayCount: 0 })).toBe("off");
  });
  it("done once the session is done", () => {
    expect(catchUpStatus({ ...base, sessionDone: true })).toBe("done");
  });
  it("skipped", () => {
    expect(catchUpStatus({ ...base, skipped: true })).toBe("skipped");
  });
  it("open while days remain", () => {
    expect(catchUpStatus({ ...base, allDaysDone: false })).toBe("open");
  });
  it("open, not empty, mid-round with nothing skipped yet", () => {
    expect(catchUpStatus({ ...base, allDaysDone: false, suggestionCount: 0 })).toBe("open");
  });
  it("empty without suggestions", () => {
    expect(catchUpStatus({ ...base, suggestionCount: 0 })).toBe("empty");
  });
  it("next otherwise", () => {
    expect(catchUpStatus(base)).toBe("next");
  });
  it("done wins over skipped", () => {
    expect(catchUpStatus({ ...base, sessionDone: true, skipped: true })).toBe("done");
  });
  it("an early catch-up is done", () => {
    expect(catchUpStatus({ ...base, sessionDone: true, allDaysDone: false })).toBe("done");
  });
});

describe("isCatchUpSettled", () => {
  it("off, done, skipped and empty settle the round", () => {
    const all: CatchUpStatus[] = ["off", "open", "next", "done", "skipped", "empty"];
    expect(all.filter(isCatchUpSettled)).toEqual(["off", "done", "skipped", "empty"]);
  });
});

describe("roundProgress", () => {
  const days = [
    { id: "d3", orderIndex: 3 }, { id: "d1", orderIndex: 1 }, { id: "d0", orderIndex: 0 },
    { id: "d4", orderIndex: 4 }, { id: "d2", orderIndex: 2 },
  ];
  const allDone = new Set(days.map((d) => d.id));
  it("three of five done, catch-up open", () => {
    const r = roundProgress({ days, doneDayIds: new Set(["d0", "d1", "d2"]), complete: false, catchUp: "open" });
    expect(r).toEqual({ done: 3, total: 6, next: { kind: "day", id: "d3" } });
  });
  it("five of five done, catch-up next", () => {
    const r = roundProgress({ days, doneDayIds: allDone, complete: false, catchUp: "next" });
    expect(r).toEqual({ done: 5, total: 6, next: { kind: "catchUp" } });
  });
  it("complete with catch-up done", () => {
    const r = roundProgress({ days, doneDayIds: allDone, complete: true, catchUp: "done" });
    expect(r).toEqual({ done: 6, total: 6, next: { kind: "day", id: "d0" } });
  });
  it("complete with catch-up off", () => {
    const r = roundProgress({ days, doneDayIds: allDone, complete: true, catchUp: "off" });
    expect(r).toEqual({ done: 5, total: 5, next: { kind: "day", id: "d0" } });
  });
  it("a skipped or empty catch-up is not shown", () => {
    expect(roundProgress({ days, doneDayIds: allDone, complete: false, catchUp: "skipped" }))
      .toEqual({ done: 5, total: 5, next: null });
    expect(roundProgress({ days, doneDayIds: allDone, complete: false, catchUp: "empty" }))
      .toEqual({ done: 5, total: 5, next: null });
  });
  it("counts only plan days", () => {
    const r = roundProgress({ days, doneDayIds: new Set(["d0", "gone"]), complete: false, catchUp: "off" });
    expect(r).toEqual({ done: 1, total: 5, next: { kind: "day", id: "d1" } });
  });
  it("no days", () => {
    expect(roundProgress({ days: [], doneDayIds: new Set(), complete: true, catchUp: "off" }))
      .toEqual({ done: 0, total: 0, next: null });
  });
});
