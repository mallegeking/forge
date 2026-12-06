import { db } from "./index";
import { programDays, settings, workoutSessions } from "./schema";
import { eq, gte, ne } from "drizzle-orm";
import { getSetting } from "@/lib/settings-store";
import { ROUND_KEYS } from "@/lib/round";
import { computeTrainingWeek } from "@/lib/progression";
import { resequenceByWeekday, startOfIsoWeek } from "@/lib/rotation";
import { FREESTYLE_PROGRAM_ID } from "@/lib/freestyle";

// One-off upgrade from calendar weeks to rounds. Run once per installation,
// in the timezone the app runs in (the week boundary is local time), before
// the first workout on the new version:
//
//   npm run db:cutover
//
// The current training week becomes the current round, this week's sessions
// join it, a deload postponed for this week stays postponed for this round,
// and each plan's days are put in their old weekday order. Every write happens
// in one transaction with the marker last, so a run that dies halfway leaves
// nothing behind, and a run after a successful one changes nothing.

const MARKER_KEY = "rotationCutoverDone";

async function cutover() {
  if ((await getSetting(MARKER_KEY)) === "1") {
    console.log("Rotation cutover already done, nothing changed.");
    process.exit(0);
  }

  const now = new Date();
  const [startIso, postponedWeek] = await Promise.all([
    getSetting("trainingStartDate"),
    getSetting("deloadPostponedWeek"),
  ]);
  const round = startIso ? computeTrainingWeek(new Date(startIso), now) : 1;
  const weekStart = startOfIsoWeek(now);

  // Every plan, active or not; the reserved freestyle day keeps its fixed slot.
  const days = await db
    .select({
      id: programDays.id,
      programId: programDays.programId,
      dayOfWeek: programDays.dayOfWeek,
      orderIndex: programDays.orderIndex,
    })
    .from(programDays)
    .where(ne(programDays.programId, FREESTYLE_PROGRAM_ID));
  const daysByProgram = new Map<string, typeof days>();
  for (const day of days) {
    daysByProgram.set(day.programId, [
      ...(daysByProgram.get(day.programId) ?? []),
      day,
    ]);
  }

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

    for (const programDaysList of daysByProgram.values()) {
      for (const { id, orderIndex } of resequenceByWeekday(programDaysList)) {
        await tx
          .update(programDays)
          .set({ orderIndex })
          .where(eq(programDays.id, id));
      }
    }

    await put(MARKER_KEY, "1");
    return stampedRows.length;
  });

  console.log(
    `Rotation cutover complete: round ${round}, ${stamped} sessions stamped, ${daysByProgram.size} programs re-sequenced.`
  );
  process.exit(0);
}

cutover().catch((err) => {
  console.error("Rotation cutover failed:", err);
  process.exit(1);
});
