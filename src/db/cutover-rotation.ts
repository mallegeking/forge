import { db } from "./index";
import { programDays, programs, settings, workoutSessions } from "./schema";
import { asc, eq, gte, ne } from "drizzle-orm";
import { getSetting } from "@/lib/settings-store";
import { ROUND_KEYS } from "@/lib/round";
import { computeTrainingWeek } from "@/lib/progression";
import {
  cutoverDecision,
  cutoverPlanOrder,
  startOfIsoWeek,
} from "@/lib/rotation";
import { FREESTYLE_PROGRAM_ID } from "@/lib/freestyle";

// One-off upgrade from calendar weeks to rounds. Run once per installation,
// in the timezone the app runs in (the week boundary is local time), before
// the new version is used at all — no workout, no plan edit, no "Restart at
// round 1":
//
//   npm run db:cutover
//
// The current training week becomes the current round, this week's sessions
// join it, a deload postponed for this week stays postponed for this round,
// and each plan's days are put in their old weekday order. Every write happens
// in one transaction with the marker last, so a run that dies halfway leaves
// nothing behind, and a run after a successful one changes nothing. A database
// already used in rounds in a way this would undo (round counter restarted, or
// past the training week) is refused without writing anything.

const MARKER_KEY = "rotationCutoverDone";

/**
 * The database this run works on, without credentials: the path for a
 * `file:` URL, otherwise the URL without user, password or query (where an
 * auth token can sit). Same default as src/db/index.ts.
 */
function describeTarget(): string {
  const raw = process.env.TURSO_DATABASE_URL ?? "file:local.db";
  if (raw.startsWith("file:")) return raw.slice("file:".length);
  try {
    const url = new URL(raw);
    url.username = "";
    url.password = "";
    url.search = "";
    return url.toString();
  } catch {
    return "(unparseable TURSO_DATABASE_URL)";
  }
}

async function cutover() {
  console.log(`Database: ${describeTarget()}`);

  if ((await getSetting(MARKER_KEY)) === "1") {
    console.log("Rotation cutover already done, nothing changed.");
    process.exit(0);
  }

  const now = new Date();
  const [startIso, postponedWeek, currentRound, roundBase] = await Promise.all([
    getSetting("trainingStartDate"),
    getSetting("deloadPostponedWeek"),
    getSetting(ROUND_KEYS.current),
    getSetting(ROUND_KEYS.base),
  ]);
  const week = startIso ? computeTrainingWeek(new Date(startIso), now) : 1;
  const decision = cutoverDecision({ currentRound, roundBase, week });
  if (!decision.ok) {
    console.error(
      `Rotation cutover refused, nothing changed: ${decision.reason} ` +
        "This database has already been used in rounds; the cutover would undo that."
    );
    process.exit(1);
  }
  const { round } = decision;
  const weekStart = startOfIsoWeek(now);

  // Every plan, active or not; the reserved freestyle day keeps its fixed slot.
  const rows = await db
    .select({
      id: programDays.id,
      programId: programDays.programId,
      programName: programs.name,
      dayOfWeek: programDays.dayOfWeek,
      orderIndex: programDays.orderIndex,
    })
    .from(programDays)
    .innerJoin(programs, eq(programDays.programId, programs.id))
    .where(ne(programDays.programId, FREESTYLE_PROGRAM_ID))
    .orderBy(asc(programs.name), asc(programDays.orderIndex));
  const plans = new Map<string, { name: string; days: typeof rows }>();
  for (const row of rows) {
    const plan = plans.get(row.programId) ?? { name: row.programName, days: [] };
    plan.days.push(row);
    plans.set(row.programId, plan);
  }
  const results = [...plans.values()].map((plan) => ({
    name: plan.name,
    days: plan.days,
    ...cutoverPlanOrder(plan.days),
  }));

  const stamped = await db.transaction(async (tx) => {
    const put = (key: string, value: string) =>
      tx
        .insert(settings)
        .values({ key, value })
        .onConflictDoUpdate({ target: settings.key, set: { value } });

    await put(ROUND_KEYS.current, String(round));
    await put(ROUND_KEYS.base, "0");

    // This calendar week's sessions, every plan and freestyle included.
    const stampedRows = await tx
      .update(workoutSessions)
      .set({ roundNumber: round })
      .where(gte(workoutSessions.performedAt, weekStart))
      .returning({ id: workoutSessions.id });

    if (postponedWeek === String(round)) {
      await put(ROUND_KEYS.postponed, String(round));
    }

    for (const { days, order } of results) {
      const oldIndex = new Map(days.map((d) => [d.id, d.orderIndex]));
      for (const { id, orderIndex } of order) {
        if (oldIndex.get(id) === orderIndex) continue;
        await tx
          .update(programDays)
          .set({ orderIndex })
          .where(eq(programDays.id, id));
      }
    }

    await put(MARKER_KEY, "1");
    return stampedRows.length;
  });

  for (const { name, changed } of results) {
    console.log(`  ${name}: ${changed ? "day order changed" : "day order unchanged"}`);
  }
  const reordered = results.filter((r) => r.changed).length;
  console.log(
    `Rotation cutover complete: round ${round}, ${stamped} sessions stamped, ` +
      `${reordered} of ${results.length} plans re-ordered.`
  );
  process.exit(0);
}

cutover().catch((err) => {
  console.error("Rotation cutover failed:", err);
  process.exit(1);
});
