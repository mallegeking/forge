import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  isSessionDone, doneDayIds, nextUp, isRoundComplete, isDeloadRound,
  resolveRound, parseRestWeekdays, formatRestWeekdays, isRestDay, mayStartSession,
  resequenceByWeekday, daysBetween, isoWeekday, startOfIsoWeek, type RoundSession,
  displayRoundOf, progressAfterSession, cutoverDecision, cutoverPlanOrder, isDeloadFor,
} from "./rotation";

const days = [
  { id: "push", orderIndex: 0 },
  { id: "legs", orderIndex: 1 },
  { id: "pull", orderIndex: 2 },
];
const at = (d: number, h = 10, m = 0) => new Date(2026, 11, d, h, m);
const session = (dayId: string, over: Partial<RoundSession> = {}): RoundSession => ({
  dayId, performedAt: at(1), completedAt: at(1, 11), setCount: 12, isDeload: false, ...over,
});
const now = at(6);

describe("isSessionDone", () => {
  it("a completed session is done", () => {
    expect(isSessionDone(session("push"), now)).toBe(true);
  });
  it("an unfinished session from today is not done", () => {
    expect(isSessionDone(session("push", { performedAt: at(6, 8), completedAt: null }), now)).toBe(false);
  });
  it("an unfinished session from an earlier date with sets is done", () => {
    expect(isSessionDone(session("push", { completedAt: null, setCount: 1 }), now)).toBe(true);
  });
  it("a completed session with no sets is not done", () => {
    expect(isSessionDone(session("push", { setCount: 0 }), now)).toBe(false);
  });
  it("a completed session with one set is done", () => {
    expect(isSessionDone(session("push", { setCount: 1 }), now)).toBe(true);
  });
  it("an unfinished session from an earlier date with no sets is not done", () => {
    expect(isSessionDone(session("push", { performedAt: at(2), completedAt: null, setCount: 0 }), now)).toBe(false);
  });
  it("an unfinished session with no sets is never done", () => {
    expect(isSessionDone(session("push", { completedAt: null, setCount: 0 }), now)).toBe(false);
  });
  it("23:50 session counts at 00:10", () => {
    const s = session("push", { performedAt: at(5, 23, 50), completedAt: null, setCount: 3 });
    expect(isSessionDone(s, at(6, 0, 10))).toBe(true);
  });
});

describe("next up", () => {
  it("is the first day when nothing is done", () => {
    expect(nextUp(days, new Set())?.id).toBe("push");
  });
  it("skips done days", () => {
    expect(nextUp(days, new Set(["push"]))?.id).toBe("legs");
  });
  it("a day done out of order leaves the skipped day next", () => {
    expect(nextUp(days, new Set(["push", "pull"]))?.id).toBe("legs");
  });
  it("is null when every day is done", () => {
    expect(nextUp(days, new Set(["push", "legs", "pull"]))).toBeNull();
  });
  it("empty plan", () => {
    expect(nextUp([], new Set())).toBeNull();
    expect(isRoundComplete([], new Set())).toBe(false);
  });
  it("foreign day ids", () => {
    const done = doneDayIds(days, [session("push"), session("deleted-day")], now);
    expect([...done]).toEqual(["push"]);
  });
});

describe("resolveRound", () => {
  const base = { storedRound: 27, base: 0, days, postponedRound: null, now };
  it("describes the stored round while it is open", () => {
    const r = resolveRound({ ...base, sessions: [session("push")] });
    expect(r).toMatchObject({ round: 27, displayRound: 27, advanced: false });
    expect(r.nextDay?.id).toBe("legs");
  });
  it("moves to the next round once every day is done", () => {
    const r = resolveRound({ ...base, sessions: [session("push"), session("legs"), session("pull")] });
    expect(r).toMatchObject({ round: 28, displayRound: 28, advanced: true, deloadStarted: false });
    expect(r.doneDayIds.size).toBe(0);
    expect(r.nextDay?.id).toBe("push");
  });
  it("does not advance on its own", () => {
    // Last day reopened: its session is unfinished again, started today.
    const reopened = session("pull", { performedAt: at(6, 9), completedAt: null });
    const r = resolveRound({ ...base, sessions: [session("push"), session("legs"), reopened] });
    expect(r).toMatchObject({ round: 27, advanced: false });
    expect(r.nextDay?.id).toBe("pull");
  });
  it("deloads every fourth display round", () => {
    expect(isDeloadRound(4)).toBe(true);
    expect(isDeloadRound(8)).toBe(true);
    expect(isDeloadRound(5)).toBe(false);
    expect(isDeloadRound(0)).toBe(false);
    expect(resolveRound({ ...base, storedRound: 28, sessions: [] }).isDeload).toBe(true);
  });
  it("honours a postponed deload for that round only", () => {
    expect(resolveRound({ ...base, storedRound: 28, postponedRound: "28", sessions: [] }).isDeload).toBe(false);
    expect(resolveRound({ ...base, storedRound: 32, postponedRound: "28", sessions: [] }).isDeload).toBe(true);
  });
  it("reports a started deload", () => {
    const r = resolveRound({ ...base, storedRound: 28, sessions: [session("push", { isDeload: true })] });
    expect(r.deloadStarted).toBe(true);
  });
  it("an advanced round can be a deload round", () => {
    const all = [session("push"), session("legs"), session("pull")];
    const r = resolveRound({ ...base, sessions: all });
    expect(r).toMatchObject({ round: 28, advanced: true, isDeload: true });
  });
  it("a deload postponed for the advanced round is honoured", () => {
    const all = [session("push"), session("legs"), session("pull")];
    const r = resolveRound({ ...base, postponedRound: "28", sessions: all });
    expect(r).toMatchObject({ round: 28, advanced: true, isDeload: false });
    // A postponement of the stored round does not carry into the next one.
    expect(resolveRound({ ...base, postponedRound: "27", sessions: all }).isDeload).toBe(true);
  });
  it("display round after reset", () => {
    // Counter kept counting to 41; a reset set base to 40.
    const r = resolveRound({ ...base, storedRound: 41, base: 40, sessions: [] });
    expect(r).toMatchObject({ round: 41, displayRound: 1, isDeload: false });
  });
  it("waits for an unsettled catch-up before advancing", () => {
    const all = [session("push"), session("legs"), session("pull")];
    const r = resolveRound({ ...base, sessions: all, catchUpSettled: false });
    expect(r).toMatchObject({ round: 27, advanced: false, allDaysDone: true });
    expect(r.nextDay).toBeNull();
    expect([...r.doneDayIds].sort()).toEqual(["legs", "pull", "push"]);
  });
  it("advances once catch-up is settled", () => {
    const all = [session("push"), session("legs"), session("pull")];
    const r = resolveRound({ ...base, sessions: all, catchUpSettled: true });
    expect(r).toMatchObject({ round: 28, advanced: true, allDaysDone: false });
    expect(r.doneDayIds.size).toBe(0);
    expect(r.nextDay?.id).toBe("push");
  });
  it("reports whether every day of an open round is done", () => {
    expect(resolveRound({ ...base, sessions: [session("push")] }).allDaysDone).toBe(false);
  });
});

describe("isDeloadFor", () => {
  it("every fourth round from the base", () => {
    expect(isDeloadFor(28, 0, null)).toBe(true);
    expect(isDeloadFor(27, 0, null)).toBe(false);
    expect(isDeloadFor(44, 40, null)).toBe(true);
    expect(isDeloadFor(40, 40, null)).toBe(false);
  });
  it("not for the postponed round", () => {
    expect(isDeloadFor(28, 0, "28")).toBe(false);
    expect(isDeloadFor(32, 0, "28")).toBe(true);
  });
});

describe("rest days", () => {
  it("defaults to Sunday", () => {
    expect([...parseRestWeekdays(null)]).toEqual([7]);
  });
  it("an empty value means no rest days", () => {
    expect(parseRestWeekdays("").size).toBe(0);
  });
  it("ignores junk", () => {
    expect([...parseRestWeekdays("3,abc,0,8,7")].sort()).toEqual([3, 7]);
  });
  it("formatRestWeekdays stores sorted, de-duplicated weekdays 1–7", () => {
    expect(formatRestWeekdays([7, 6, 7, 1])).toBe("1,6,7");
    expect(formatRestWeekdays([0, 8, 2.5, -1, 3])).toBe("3");
  });
  it("formatRestWeekdays stores no rest days as an empty value", () => {
    expect(formatRestWeekdays([])).toBe("");
    expect(parseRestWeekdays(formatRestWeekdays([])).size).toBe(0);
  });
  it("isRestDay", () => {
    expect(isRestDay(7, new Set([7]))).toBe(true);
    expect(isRestDay(6, new Set([7]))).toBe(false);
  });
  it("only blocks creating a session", () => {
    expect(mayStartSession(true, false)).toBe(false);
    expect(mayStartSession(true, true)).toBe(true);
    expect(mayStartSession(false, false)).toBe(true);
  });
});

describe("helpers", () => {
  it("resequenceByWeekday puts days without a weekday last, in their old order", () => {
    expect(resequenceByWeekday([
      { id: "new2", dayOfWeek: 0, orderIndex: 4 },
      { id: "new1", dayOfWeek: 0, orderIndex: 1 },
      { id: "fri", dayOfWeek: 5, orderIndex: 3 },
      { id: "mon", dayOfWeek: 1, orderIndex: 2 },
    ])).toEqual([
      { id: "mon", orderIndex: 0 },
      { id: "fri", orderIndex: 1 },
      { id: "new1", orderIndex: 2 },
      { id: "new2", orderIndex: 3 },
    ]);
  });
  it("resequenceByWeekday orders by weekday, then old order", () => {
    expect(resequenceByWeekday([
      { id: "arms", dayOfWeek: 6, orderIndex: 0 },
      { id: "push", dayOfWeek: 1, orderIndex: 3 },
      { id: "legs", dayOfWeek: 2, orderIndex: 1 },
    ])).toEqual([
      { id: "push", orderIndex: 0 },
      { id: "legs", orderIndex: 1 },
      { id: "arms", orderIndex: 2 },
    ]);
  });
  it("daysBetween counts calendar days", () => {
    expect(daysBetween(at(3, 22), at(6, 7))).toBe(3);
    expect(daysBetween(at(6, 1), at(6, 23))).toBe(0);
  });
  describe("daysBetween across a DST change", () => {
    const original = process.env.TZ;
    beforeAll(() => { process.env.TZ = "Europe/Berlin"; });
    afterAll(() => {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    });
    const hours = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 3_600_000;

    it("spring forward: two calendar days of 47 hours", () => {
      // 2027-03-28: clocks go 02:00 -> 03:00 in Berlin.
      const a = new Date(2027, 2, 27, 12);
      const b = new Date(2027, 2, 29, 12);
      expect(hours(a, b)).toBe(47); // proves the zone applied
      expect(daysBetween(a, b)).toBe(2);
      expect(daysBetween(new Date(2027, 2, 27, 23, 30), new Date(2027, 2, 28, 0, 30))).toBe(1);
    });
    it("fall back: one calendar day of 25 hours", () => {
      // 2027-10-31: clocks go 03:00 -> 02:00 in Berlin.
      const a = new Date(2027, 9, 30, 12);
      const b = new Date(2027, 9, 31, 12);
      expect(hours(a, b)).toBe(25);
      expect(daysBetween(a, b)).toBe(1);
      expect(daysBetween(new Date(2027, 9, 31, 0, 30), new Date(2027, 9, 31, 23, 30))).toBe(0);
    });
  });
  it("isoWeekday is Monday-first", () => {
    expect(isoWeekday(at(6))).toBe(7); // 2026-12-06 is a Sunday
    expect(isoWeekday(at(7))).toBe(1);
  });
  it("startOfIsoWeek is Monday 00:00 local time", () => {
    expect(startOfIsoWeek(at(6, 23, 59))).toEqual(new Date(2026, 10, 30)); // Sunday -> previous Monday
    expect(startOfIsoWeek(new Date(2026, 10, 30))).toEqual(new Date(2026, 10, 30)); // Monday 00:00 -> itself
    expect(startOfIsoWeek(at(2, 12))).toEqual(new Date(2026, 10, 30)); // Wednesday
  });
});

describe("displayRoundOf", () => {
  it("subtracts the base", () => {
    expect(displayRoundOf(7, 4)).toBe(3);
    expect(displayRoundOf(1, 0)).toBe(1);
  });
  it("is null without a round or below 1", () => {
    expect(displayRoundOf(null, 0)).toBeNull();
    expect(displayRoundOf(4, 4)).toBeNull();
    expect(displayRoundOf(2, 5)).toBeNull();
  });
});

describe("progressAfterSession", () => {
  const plan = (session: { dayId: string; roundNumber: number | null; isFreestyle?: boolean; setCount?: number },
    done: string[], round = 3, storedRound = round) =>
    progressAfterSession({
      days, round, storedRound, doneDayIds: new Set(done),
      session: { isFreestyle: false, setCount: 1, ...session },
    });

  it("counts this session's day and names the next undone day", () => {
    const r = plan({ dayId: "push", roundNumber: 3 }, []);
    expect(r.doneCount).toBe(1);
    expect(r.next?.id).toBe("legs");
  });
  it("re-doing a done day does not add one", () => {
    const r = plan({ dayId: "push", roundNumber: 3 }, ["push"]);
    expect(r.doneCount).toBe(1);
    expect(r.next?.id).toBe("legs");
  });
  it("a day done out of order leaves the skipped day next", () => {
    const r = plan({ dayId: "pull", roundNumber: 3 }, ["push"]);
    expect(r.doneCount).toBe(2);
    expect(r.next?.id).toBe("legs");
  });
  it("completing the round: all done, next is the first day", () => {
    const r = plan({ dayId: "pull", roundNumber: 3 }, ["push", "legs"]);
    expect(r.doneCount).toBe(3);
    expect(r.next?.id).toBe("push");
  });
  it("once its round is complete but not yet advanced, the session's round reads complete", () => {
    // Stored round 3 is complete, so the round state already reports round 4.
    const r = plan({ dayId: "pull", roundNumber: 3 }, [], 4, 3);
    expect(r.doneCount).toBe(3);
    expect(r.next?.id).toBe("push");
  });
  it("a session finished with no sets counts no day and leaves the next day", () => {
    const r = plan({ dayId: "push", roundNumber: 3, setCount: 0 }, []);
    expect(r.doneCount).toBe(0);
    expect(r.next?.id).toBe("push");
    const mid = plan({ dayId: "legs", roundNumber: 3, setCount: 0 }, ["push"]);
    expect(mid.doneCount).toBe(1);
    expect(mid.next?.id).toBe("legs");
  });
  it("a session with no sets cannot complete the round", () => {
    const r = plan({ dayId: "pull", roundNumber: 3, setCount: 0 }, ["push", "legs"]);
    expect(r.doneCount).toBe(2);
    expect(r.next?.id).toBe("pull");
  });
  it("a freestyle session under the stored-round-complete exception takes the round state", () => {
    // Stored round 3 is complete, so the state already reports round 4.
    const r = plan({ dayId: "freestyle-day", roundNumber: 3, isFreestyle: true }, [], 4, 3);
    expect(r.doneCount).toBe(0);
    expect(r.next?.id).toBe("push");
  });
  it("a freestyle session takes the round state unchanged", () => {
    const r = plan({ dayId: "freestyle-day", roundNumber: 3, isFreestyle: true }, ["push"]);
    expect(r.doneCount).toBe(1);
    expect(r.next?.id).toBe("legs");
  });
  it("a session of another plan completes no day", () => {
    const r = plan({ dayId: "other-plan-day", roundNumber: 3 }, ["push"]);
    expect(r.doneCount).toBe(1);
    expect(r.next?.id).toBe("legs");
  });
  it("a session of an older round takes the current round state", () => {
    const r = plan({ dayId: "pull", roundNumber: 1 }, ["push"]);
    expect(r.doneCount).toBe(1);
    expect(r.next?.id).toBe("legs");
    const pre = plan({ dayId: "pull", roundNumber: null }, ["push"]);
    expect(pre.doneCount).toBe(1);
    expect(pre.next?.id).toBe("legs");
  });
  it("an older round stays on the current state after the stored round moved on", () => {
    // Round 4 is stored (a session was started in it); a round-3 session is history.
    const r = plan({ dayId: "pull", roundNumber: 3 }, [], 4, 4);
    expect(r.doneCount).toBe(0);
    expect(r.next?.id).toBe("push");
  });
  it("empty plan", () => {
    const r = progressAfterSession({
      days: [], round: 1, storedRound: 1, doneDayIds: new Set(),
      session: { dayId: "x", roundNumber: 1, isFreestyle: false, setCount: 1 },
    });
    expect(r).toEqual({ doneCount: 0, next: null });
  });
});

describe("cutoverDecision", () => {
  it("an untouched database goes through at the training week", () => {
    expect(cutoverDecision({ currentRound: null, roundBase: null, week: 27 })).toEqual({ ok: true, round: 27 });
  });
  it("a round counter at or below the week goes through", () => {
    expect(cutoverDecision({ currentRound: "1", roundBase: null, week: 27 })).toEqual({ ok: true, round: 27 });
    expect(cutoverDecision({ currentRound: "27", roundBase: "0", week: 27 })).toEqual({ ok: true, round: 27 });
  });
  it("refuses a restarted database (current 3, base 2)", () => {
    const d = cutoverDecision({ currentRound: "3", roundBase: "2", week: 27 });
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.reason).toMatch(/restart/i);
  });
  it("refuses a round counter above the week", () => {
    const d = cutoverDecision({ currentRound: "30", roundBase: null, week: 27 });
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.reason).toContain("30");
  });
});

describe("cutoverPlanOrder", () => {
  it("reports a changed order", () => {
    const r = cutoverPlanOrder([
      { id: "legs", dayOfWeek: 2, orderIndex: 0 },
      { id: "push", dayOfWeek: 1, orderIndex: 1 },
    ]);
    expect(r.changed).toBe(true);
    expect(r.order).toEqual([{ id: "push", orderIndex: 0 }, { id: "legs", orderIndex: 1 }]);
  });
  it("an unchanged order is not counted, even when renumbered", () => {
    // A removed middle day left a gap: same order, new indexes.
    const r = cutoverPlanOrder([
      { id: "pull", dayOfWeek: 4, orderIndex: 5 },
      { id: "push", dayOfWeek: 1, orderIndex: 0 },
      { id: "arms", dayOfWeek: 0, orderIndex: 7 },
    ]);
    expect(r.changed).toBe(false);
    expect(r.order.map((d) => d.id)).toEqual(["push", "pull", "arms"]);
  });
  it("an empty plan is unchanged", () => {
    expect(cutoverPlanOrder([])).toEqual({ order: [], changed: false });
  });
});
