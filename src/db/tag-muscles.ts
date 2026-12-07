import { db } from "./index";
import { describeTarget } from "./describe-target";
import { exercises } from "./schema";
import { and, asc, eq, isNull, or } from "drizzle-orm";
import { planTagFill } from "@/lib/exercise-catalog";
import { formatSecondaryMuscles } from "@/lib/muscles";

// Fills in muscle tags for the exercises already in the library, from the
// built-in catalog (see lib/exercise-catalog). A dry run by default: it lists
// every exercise and what would happen to it, and writes nothing.
//
//   npm run db:tags              # dry run
//   npm run db:tags -- --apply   # write
//
// An exercise that already has a primary or a secondary muscle is never
// overwritten (the UPDATE repeats that guard), so a second run changes
// nothing. All writes happen in one transaction.

const STATUS = {
  tag: "will tag",
  keep: "already tagged",
  "no-match": "no match",
} as const;

async function tagMuscles() {
  const apply = process.argv.slice(2).includes("--apply");
  console.log(`Database: ${describeTarget()}`);

  const rows = await db
    .select({
      id: exercises.id,
      name: exercises.name,
      primaryMuscle: exercises.primaryMuscle,
      secondaryMuscles: exercises.secondaryMuscles,
    })
    .from(exercises)
    .orderBy(asc(exercises.name));
  const stored = new Map(rows.map((r) => [r.id, r]));
  const decisions = planTagFill(rows);

  const nameWidth = Math.max(0, ...decisions.map((d) => d.name.length));
  for (const d of decisions) {
    let primary = "-";
    let secondary = "-";
    if (d.tags) {
      primary = d.tags.primary;
      secondary = formatSecondaryMuscles(d.tags.secondary, d.tags.primary) || "-";
    } else if (d.action === "keep") {
      const row = stored.get(d.id);
      primary = row?.primaryMuscle || "-";
      secondary = row?.secondaryMuscles || "-";
    }
    console.log(
      `  ${d.name.padEnd(nameWidth)}  ${primary.padEnd(11)}  ${secondary.padEnd(30)}  ${STATUS[d.action]}`
    );
  }

  const toTag = decisions.filter((d) => d.action === "tag");
  const kept = decisions.filter((d) => d.action === "keep").length;
  const unmatched = decisions.filter((d) => d.action === "no-match").length;

  if (!apply) {
    console.log(
      `Dry run: ${toTag.length} to tag, ${kept} already tagged, ${unmatched} without a match. ` +
        "Nothing was written. Run with --apply to write."
    );
    process.exit(0);
  }

  let tagged = 0;
  await db.transaction(async (tx) => {
    for (const { id, tags } of toTag) {
      if (!tags) continue;
      // Only while both columns are still empty, as planTagFill decided.
      const result = await tx
        .update(exercises)
        .set({
          primaryMuscle: tags.primary,
          secondaryMuscles: formatSecondaryMuscles(tags.secondary, tags.primary),
        })
        .where(
          and(
            eq(exercises.id, id),
            or(isNull(exercises.primaryMuscle), eq(exercises.primaryMuscle, "")),
            or(isNull(exercises.secondaryMuscles), eq(exercises.secondaryMuscles, ""))
          )
        );
      tagged += result.rowsAffected;
    }
  });
  console.log(`Tagged ${tagged} exercises.`);
  process.exit(0);
}

tagMuscles().catch((err) => {
  console.error("Muscle tag fill failed:", err);
  process.exit(1);
});
