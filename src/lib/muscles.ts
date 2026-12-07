// The muscle vocabulary exercises are tagged with. Pure, no database access:
// the catch-up rules weigh what was skipped by these keys, and the database
// stores them as plain text (`primary_muscle`, comma-separated
// `secondary_muscles`), so everything read back goes through the parsers here.

export const MUSCLES = [
  "chest",
  "lats",
  "upper_back",
  "front_delts",
  "side_delts",
  "rear_delts",
  "biceps",
  "triceps",
  "forearms",
  "quads",
  "hamstrings",
  "glutes",
  "adductors",
  "calves",
  "abs",
  "lower_back",
] as const;

export type Muscle = (typeof MUSCLES)[number];

export type MuscleTags = { primary: Muscle; secondary: Muscle[] };

/** Credit a set gives its exercise's primary muscle. */
export const PRIMARY_CREDIT = 1;
/** Credit a set gives each of its exercise's secondary muscles. */
export const SECONDARY_CREDIT = 0.5;

const MUSCLE_SET: ReadonlySet<string> = new Set(MUSCLES);

export function isMuscle(value: unknown): value is Muscle {
  return typeof value === "string" && MUSCLE_SET.has(value);
}

/** A stored primary muscle; anything outside the vocabulary reads as none. */
export function parseMuscle(value: string | null): Muscle | null {
  return isMuscle(value) ? value : null;
}

/** Stored secondary muscles, in stored order, without unknown keys or repeats. */
export function parseSecondaryMuscles(value: string | null): Muscle[] {
  if (!value) return [];
  const out: Muscle[] = [];
  for (const part of value.split(",")) {
    const key = part.trim();
    if (isMuscle(key) && !out.includes(key)) out.push(key);
  }
  return out;
}

/**
 * The stored form of secondary muscles: vocabulary order, de-duplicated,
 * without the primary; "" for none.
 */
export function formatSecondaryMuscles(
  muscles: Muscle[],
  primary: Muscle | null
): string {
  const wanted = new Set(muscles);
  return MUSCLES.filter((m) => m !== primary && wanted.has(m)).join(",");
}
