// round.ts and the catch-up mutations against a real SQLite file: the layer
// that moves the round counter, so a regression that rewinds or
// double-advances the round fails here rather than on live data.
//
// SAFETY: this file must never open a database it did not create. The
// db-tools container sets TURSO_DATABASE_URL to the live database, and
// scratch URLs get passed to `npm test`. So the URL is overwritten here,
// unconditionally, with a fresh file under the OS temp directory, and every
// app module (all of which reach `@/db`) is loaded with a dynamic import
// after that, never with a static one. Only node built-ins and vitest are
// imported statically.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const TMP_ROOT = fs.realpathSync(os.tmpdir());
const TMP_DIR = fs.mkdtempSync(path.join(TMP_ROOT, "forge-round-test-"));
process.env.TURSO_DATABASE_URL = `file:${path.join(TMP_DIR, "unused.db")}`;
delete process.env.TURSO_AUTH_TOKEN;

let dbFile = "";
let fileCount = 0;

/** Point `@/db` at a new, empty file in TMP_DIR and reload every app module. */
async function freshDatabase() {
  fileCount += 1;
  dbFile = path.join(TMP_DIR, `round-${fileCount}.db`);
  process.env.TURSO_DATABASE_URL = `file:${dbFile}`;
  delete process.env.TURSO_AUTH_TOKEN;
  // Belt and braces: refuse to go on unless the URL names our own file.
  if (!dbFile.startsWith(TMP_DIR + path.sep) || fs.existsSync(dbFile)) {
    throw new Error(`refusing to use ${process.env.TURSO_DATABASE_URL}`);
  }
  vi.resetModules();
  const dbModule = await import("@/db");
  const schema = await import("@/db/schema");
  const mutations = await import("@/lib/mutations");
  const round = await import("@/lib/round");
  const settingsStore = await import("@/lib/settings-store");
  const rotation = await import("@/lib/rotation");
  const catchup = await import("@/lib/catchup");
  return { db: dbModule.db, schema, ...mutations, ...round, ...settingsStore, ...rotation, ...catchup };
}

type App = Awaited<ReturnType<typeof freshDatabase>>;

let schemaStatements: string[] = [];
let app: App;
let plan: { programId: string; dayA: string; dayB: string; press: string; raise: string; squat: string; curl: string };

beforeAll(async () => {
  // The whole schema as CREATE statements, generated from src/db/schema.ts.
  const schema = await import("@/db/schema");
  const { generateSQLiteDrizzleJson, generateSQLiteMigration } = await import("drizzle-kit/api");
  const empty = await generateSQLiteDrizzleJson({});
  const current = await generateSQLiteDrizzleJson(schema as Record<string, unknown>);
  schemaStatements = await generateSQLiteMigration(empty, current);
});

beforeEach(async () => {
  app = await freshDatabase();
  for (const statement of schemaStatements) await app.db.run(statement);
  expect(fs.existsSync(dbFile)).toBe(true);
  plan = await seed();
});

afterEach(() => {
  app.db.$client.close();
});

afterAll(() => {
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
});

/**
 * Round 29 (not a deload), no rest days, one active plan through the app's
 * own mutations: day A lists press and raise, day B squat and curl. The
 * exercise names are in the tag tables, so createExercise tags them.
 */
async function seed() {
  await app.setSetting(app.ROUND_KEYS.restWeekdays, "");
  await app.setSetting(app.ROUND_KEYS.current, "29");
  await app.setSetting(app.ROUND_KEYS.base, "0");
  const programId = await app.createProgram("Plan");
  await app.setActiveProgram(programId);
  const dayA = await app.addProgramDay({ programId, name: "A" });
  const dayB = await app.addProgramDay({ programId, name: "B" });
  const exercise = (name: string, type: "compound" | "isolation") =>
    app.createExercise({ name, type, defaultRestSeconds: 90 });
  const press = await exercise("Flat DB Press", "compound");
  const raise = await exercise("Lateral Raise Machine", "isolation");
  const squat = await exercise("Barbell Squat", "compound");
  const curl = await exercise("Leg Curl", "isolation");
  const rx = { targetSets: 3, repMin: 8, repMax: 12 };
  await app.addExerciseToDay({ dayId: dayA, exerciseId: press, ...rx });
  await app.addExerciseToDay({ dayId: dayA, exerciseId: raise, ...rx });
  await app.addExerciseToDay({ dayId: dayB, exerciseId: squat, ...rx });
  await app.addExerciseToDay({ dayId: dayB, exerciseId: curl, ...rx });
  return { programId, dayA, dayB, press, raise, squat, curl };
}

/** Start a plan day, log one set of each exercise given, finish it. */
async function doDay(dayId: string, exerciseIds: string[]) {
  const id = await app.startOrResumeSession(dayId);
  if (!id) throw new Error("plan session refused");
  for (const exerciseId of exerciseIds) {
    await app.logSet({ sessionId: id, exerciseId, weightKg: 20, reps: 10 });
  }
  await app.completeSession(id);
  return id;
}

/** Day A with raise skipped, then day B in full: catch-up is next with raise. */
async function toCatchUpNext() {
  await doDay(plan.dayA, [plan.press]);
  await doDay(plan.dayB, [plan.squat, plan.curl]);
}

async function state() {
  const s = await app.getRoundState();
  return {
    round: s.round,
    storedRound: await app.getStoredRound(),
    doneDays: s.doneDayIds.size,
    status: s.catchUp.status,
    picks: s.catchUp.picks.map((p) => p.exerciseId),
    openSessionId: s.catchUp.openSessionId,
  };
}

async function catchUpSessions() {
  const { workoutSessions } = app.schema;
  const { eq } = await import("drizzle-orm");
  return app.db
    .select({ id: workoutSessions.id, round: workoutSessions.roundNumber })
    .from(workoutSessions)
    .where(eq(workoutSessions.dayId, app.CATCHUP_DAY_ID));
}

it("runs on its own temporary file, never on an ambient database", () => {
  expect(process.env.TURSO_DATABASE_URL).toBe(`file:${dbFile}`);
  expect(dbFile.startsWith(TMP_ROOT)).toBe(true);
});

describe("the seeded round", () => {
  it("starts at round 29 with catch-up open and nothing done", async () => {
    expect(await state()).toEqual({
      round: 29, storedRound: 29, doneDays: 0, status: "open", picks: [], openSessionId: null,
    });
  });

  it("waits on catch-up once every day is done with a must skipped", async () => {
    await toCatchUpNext();
    expect(await state()).toMatchObject({ round: 29, storedRound: 29, doneDays: 2, status: "next", picks: [plan.raise] });
  });
});

describe("no rewind", () => {
  it("a round completed with catch-up done stays complete after addExerciseToDay", async () => {
    await toCatchUpNext();
    const id = await app.startCatchUpSession();
    expect(id).not.toBeNull();
    await app.logSet({ sessionId: id!, exerciseId: plan.raise, weightKg: 20, reps: 10 });
    await app.completeSession(id!);
    expect(await state()).toMatchObject({ round: 30, storedRound: 29, doneDays: 0 });

    const extra = await app.createExercise({ name: "Leg Extension", type: "isolation", defaultRestSeconds: 90 });
    await app.addExerciseToDay({ dayId: plan.dayA, exerciseId: extra, targetSets: 3, repMin: 8, repMax: 12 });
    // The edit persisted the move first, so round 29 can no longer reopen.
    expect(await state()).toMatchObject({ round: 30, storedRound: 30, doneDays: 0, status: "open", picks: [] });
  });

  it("a round completed with nothing left over stays complete after addExerciseToDay on a done day", async () => {
    await doDay(plan.dayA, [plan.press, plan.raise]);
    await doDay(plan.dayB, [plan.squat, plan.curl]);
    expect(await state()).toMatchObject({ round: 30, storedRound: 29 });

    const extra = await app.createExercise({ name: "Leg Extension", type: "isolation", defaultRestSeconds: 90 });
    await app.addExerciseToDay({ dayId: plan.dayA, exerciseId: extra, targetSets: 3, repMin: 8, repMax: 12 });
    expect(await state()).toMatchObject({ round: 30, storedRound: 30, doneDays: 0, status: "open", picks: [] });
  });

  it("a round completed with catch-up off stays complete after switching catch-up on", async () => {
    await app.setCatchUpSettings(plan.programId, { enabled: false });
    await toCatchUpNext();
    expect(await state()).toMatchObject({ round: 30, storedRound: 29, status: "off" });

    await app.setCatchUpSettings(plan.programId, { enabled: true });
    expect(await state()).toMatchObject({ round: 30, storedRound: 30, doneDays: 0, status: "open", picks: [] });
  });
});

describe("startCatchUpSession", () => {
  it("returns null on a rest day, and starts once the rest day is cleared", async () => {
    await toCatchUpNext();
    await app.setRestWeekdays([app.isoWeekday(new Date())]);
    expect(await state()).toMatchObject({ status: "next", picks: [plan.raise] });
    expect(await app.startCatchUpSession()).toBeNull();
    expect(await catchUpSessions()).toEqual([]);

    await app.setRestWeekdays([]);
    expect(await app.startCatchUpSession()).not.toBeNull();
  });

  it("returns null when catch-up is done", async () => {
    // Early catch-up: day A with raise skipped, catch-up done before day B.
    await doDay(plan.dayA, [plan.press]);
    const id = await app.startCatchUpSession();
    expect(id).not.toBeNull();
    await app.logSet({ sessionId: id!, exerciseId: plan.raise, weightKg: 20, reps: 10 });
    await app.completeSession(id!);
    expect(await state()).toMatchObject({ round: 29, status: "done" });

    expect(await app.startCatchUpSession()).toBeNull();
    expect(await catchUpSessions()).toHaveLength(1);
  });

  it("returns null with no picks", async () => {
    await doDay(plan.dayA, [plan.press, plan.raise]);
    expect(await state()).toMatchObject({ round: 29, status: "open", picks: [] });
    expect(await app.startCatchUpSession()).toBeNull();
    expect(await catchUpSessions()).toEqual([]);
  });

  it("resumes the open session of the round instead of starting another", async () => {
    await toCatchUpNext();
    const id = await app.startCatchUpSession();
    expect(id).not.toBeNull();
    expect(await app.startCatchUpSession()).toBe(id);
    expect((await state()).openSessionId).toBe(id);
    expect(await catchUpSessions()).toHaveLength(1);
  });
});

describe("skipCatchUp", () => {
  it("writes nothing while catch-up is open", async () => {
    await doDay(plan.dayA, [plan.press]);
    const before = await state();
    expect(before).toMatchObject({ status: "open", picks: [plan.raise] });
    await app.skipCatchUp();
    expect(await app.getSetting(app.ROUND_KEYS.catchUpSkipped)).toBeNull();
    expect(await app.getSetting(app.ROUND_KEYS.current)).toBe("29");
    expect(await state()).toEqual(before);
  });

  it("completes the round when catch-up is next", async () => {
    await toCatchUpNext();
    await app.skipCatchUp();
    expect(await app.getSetting(app.ROUND_KEYS.catchUpSkipped)).toBe("29");
    expect(await state()).toMatchObject({ round: 30, doneDays: 0, status: "open", picks: [] });
  });
});

describe("an open catch-up session", () => {
  it("does not complete the round while sets are logged in it", async () => {
    await toCatchUpNext();
    const id = await app.startCatchUpSession();
    await app.logSet({ sessionId: id!, exerciseId: plan.raise, weightKg: 20, reps: 10 });
    await app.logSet({ sessionId: id!, exerciseId: plan.raise, weightKg: 20, reps: 10 });
    expect(await state()).toMatchObject({
      round: 29, storedRound: 29, status: "next", picks: [plan.raise], openSessionId: id,
    });

    await app.completeSession(id!);
    expect(await state()).toMatchObject({ round: 30, status: "open", openSessionId: null });
  });

  it("is not resumed in the next round after startNewRound", async () => {
    await toCatchUpNext();
    const id = await app.startCatchUpSession();
    expect(id).not.toBeNull();

    await app.startNewRound();
    expect(await state()).toMatchObject({
      round: 30, storedRound: 30, status: "open", picks: [], openSessionId: null,
    });
    expect(await app.startCatchUpSession()).toBeNull();
    expect(await catchUpSessions()).toEqual([{ id, round: 29 }]);
  });

  it("is not reported open once a skip moved the round on", async () => {
    await toCatchUpNext();
    const id = await app.startCatchUpSession();
    expect((await state()).openSessionId).toBe(id);

    await app.skipCatchUp();
    expect(await state()).toMatchObject({ round: 30, storedRound: 29, openSessionId: null });
  });
});
