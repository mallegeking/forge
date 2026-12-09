// A built-in catalog of common gym movements and machines, offered as
// suggestions in the exercise picker. Pure app data — nothing here touches the
// database: an entry only becomes a real `exercises` row when you pick it, so
// your library stays the list of things you actually train.
//
// This is deliberately NOT the seed (src/db/seed.ts). The seed holds YOUR 28
// movements with their injury notes and wipes the DB when it runs; the catalog
// is a superset you draw from while building a plan. Entries whose name already
// exists in the library are filtered out, so seeded lifts never show up twice.
//
// Every entry also carries its muscle tags (one primary, the main helpers as
// secondary), and LIBRARY_MUSCLE_TAGS covers the athlete's own movements that
// have no catalog twin; `muscleTagsFor` looks a name up in both.

import type { ExerciseType } from "./progression";
import type { Muscle, MuscleTags } from "./muscles";

export type CatalogEntry = {
  name: string;
  /** compound = multi-joint (longer rest, bigger jumps); isolation otherwise. */
  type: ExerciseType;
  /** Weighted bodyweight lift — logged weights are ADDED load ("+7.5 kg"). */
  isBodyweightPlus?: boolean;
  /** The muscle the movement trains most. */
  primary: Muscle;
  /** The main helpers; none for a single-joint lift. */
  secondary?: Muscle[];
};

export const EXERCISE_CATALOG: CatalogEntry[] = [
  // --- Chest ---------------------------------------------------------------
  {
    name: "Barbell Bench Press",
    type: "compound",
    primary: "chest",
    secondary: ["front_delts", "triceps"],
  },
  {
    name: "Incline Barbell Press",
    type: "compound",
    primary: "chest",
    secondary: ["front_delts", "triceps"],
  },
  {
    name: "Decline Barbell Press",
    type: "compound",
    primary: "chest",
    secondary: ["front_delts", "triceps"],
  },
  {
    name: "Flat DB Press",
    type: "compound",
    primary: "chest",
    secondary: ["front_delts", "triceps"],
  },
  {
    name: "Incline DB Press",
    type: "compound",
    primary: "chest",
    secondary: ["front_delts", "triceps"],
  },
  {
    name: "Decline DB Press",
    type: "compound",
    primary: "chest",
    secondary: ["front_delts", "triceps"],
  },
  {
    name: "Chest Press Machine",
    type: "compound",
    primary: "chest",
    secondary: ["front_delts", "triceps"],
  },
  {
    name: "Incline Chest Press Machine",
    type: "compound",
    primary: "chest",
    secondary: ["front_delts", "triceps"],
  },
  {
    name: "Smith Machine Bench Press",
    type: "compound",
    primary: "chest",
    secondary: ["front_delts", "triceps"],
  },
  {
    name: "Push-Ups",
    type: "compound",
    primary: "chest",
    secondary: ["front_delts", "triceps"],
  },
  {
    name: "Weighted Dips (chest lean)",
    type: "compound",
    isBodyweightPlus: true,
    primary: "chest",
    secondary: ["front_delts", "triceps"],
  },
  {
    name: "Pec Deck / Machine Fly",
    type: "isolation",
    primary: "chest",
    secondary: ["front_delts"],
  },
  {
    name: "Cable Crossover (high to low)",
    type: "isolation",
    primary: "chest",
    secondary: ["front_delts"],
  },
  {
    name: "Cable Crossover (low to high)",
    type: "isolation",
    primary: "chest",
    secondary: ["front_delts"],
  },
  {
    name: "Incline DB Fly",
    type: "isolation",
    primary: "chest",
    secondary: ["front_delts"],
  },
  {
    name: "Flat DB Fly",
    type: "isolation",
    primary: "chest",
    secondary: ["front_delts"],
  },

  // --- Back ----------------------------------------------------------------
  {
    name: "Pull-Ups",
    type: "compound",
    isBodyweightPlus: true,
    primary: "lats",
    secondary: ["biceps", "upper_back"],
  },
  {
    name: "Chin-Ups",
    type: "compound",
    isBodyweightPlus: true,
    primary: "lats",
    secondary: ["biceps", "upper_back"],
  },
  {
    name: "Neutral-Grip Pull-Ups",
    type: "compound",
    isBodyweightPlus: true,
    primary: "lats",
    secondary: ["biceps", "upper_back"],
  },
  {
    name: "Assisted Pull-Up Machine",
    type: "compound",
    primary: "lats",
    secondary: ["biceps", "upper_back"],
  },
  {
    name: "Lat Pulldown (wide grip)",
    type: "compound",
    primary: "lats",
    secondary: ["biceps", "upper_back"],
  },
  {
    name: "Lat Pulldown (neutral grip)",
    type: "compound",
    primary: "lats",
    secondary: ["biceps", "upper_back"],
  },
  {
    name: "Lat Pulldown (reverse grip)",
    type: "compound",
    primary: "lats",
    secondary: ["biceps", "upper_back"],
  },
  {
    name: "Barbell Row",
    type: "compound",
    primary: "upper_back",
    secondary: ["lats", "biceps", "rear_delts"],
  },
  {
    name: "Pendlay Row",
    type: "compound",
    primary: "upper_back",
    secondary: ["lats", "biceps", "rear_delts"],
  },
  {
    name: "T-Bar Row",
    type: "compound",
    primary: "upper_back",
    secondary: ["lats", "biceps", "rear_delts"],
  },
  {
    name: "Chest-Supported Row Machine",
    type: "compound",
    primary: "upper_back",
    secondary: ["lats", "biceps", "rear_delts"],
  },
  {
    name: "Seated Cable Row (wide)",
    type: "compound",
    primary: "upper_back",
    secondary: ["lats", "biceps", "rear_delts"],
  },
  {
    name: "Single-Arm DB Row",
    type: "compound",
    primary: "upper_back",
    secondary: ["lats", "biceps", "rear_delts"],
  },
  {
    name: "Landmine Row (narrow grip)",
    type: "compound",
    primary: "upper_back",
    secondary: ["lats", "biceps", "rear_delts"],
  },
  {
    name: "Deadlift",
    type: "compound",
    primary: "hamstrings",
    secondary: ["glutes", "lower_back", "upper_back"],
  },
  {
    name: "Rack Pull",
    type: "compound",
    primary: "hamstrings",
    secondary: ["glutes", "lower_back", "upper_back"],
  },
  { name: "Straight-Arm Pulldown", type: "isolation", primary: "lats" },
  { name: "Cable Pullover", type: "isolation", primary: "lats" },
  { name: "Shrugs (DB)", type: "isolation", primary: "upper_back" },
  { name: "Shrugs (Barbell)", type: "isolation", primary: "upper_back" },

  // --- Shoulders -----------------------------------------------------------
  {
    name: "Overhead Press (Barbell)",
    type: "compound",
    primary: "front_delts",
    secondary: ["side_delts", "triceps"],
  },
  {
    name: "Seated DB Shoulder Press",
    type: "compound",
    primary: "front_delts",
    secondary: ["side_delts", "triceps"],
  },
  {
    name: "Arnold Press",
    type: "compound",
    primary: "front_delts",
    secondary: ["side_delts", "triceps"],
  },
  {
    name: "Shoulder Press Machine",
    type: "compound",
    primary: "front_delts",
    secondary: ["side_delts", "triceps"],
  },
  {
    name: "Smith Machine Shoulder Press",
    type: "compound",
    primary: "front_delts",
    secondary: ["side_delts", "triceps"],
  },
  {
    name: "Upright Row (Cable)",
    type: "compound",
    primary: "side_delts",
    secondary: ["upper_back"],
  },
  { name: "Lateral Raise (DB)", type: "isolation", primary: "side_delts" },
  { name: "Lateral Raise Machine", type: "isolation", primary: "side_delts" },
  { name: "Cable Lateral Raise", type: "isolation", primary: "side_delts" },
  { name: "Front Raise (DB)", type: "isolation", primary: "front_delts" },
  { name: "Cable Front Raise", type: "isolation", primary: "front_delts" },
  {
    name: "Reverse Pec Deck",
    type: "isolation",
    primary: "rear_delts",
    secondary: ["upper_back"],
  },
  {
    name: "Rear Delt Fly (DB)",
    type: "isolation",
    primary: "rear_delts",
    secondary: ["upper_back"],
  },
  {
    name: "Face Pulls",
    type: "isolation",
    primary: "rear_delts",
    secondary: ["upper_back"],
  },

  // --- Biceps --------------------------------------------------------------
  { name: "Barbell Curl", type: "isolation", primary: "biceps" },
  { name: "EZ-Bar Curl", type: "isolation", primary: "biceps" },
  { name: "DB Curl (alternating)", type: "isolation", primary: "biceps" },
  {
    name: "Hammer Curl (DB)",
    type: "isolation",
    primary: "biceps",
    secondary: ["forearms"],
  },
  { name: "Incline DB Curl", type: "isolation", primary: "biceps" },
  { name: "Preacher Curl (Machine)", type: "isolation", primary: "biceps" },
  { name: "Preacher Curl (EZ-Bar)", type: "isolation", primary: "biceps" },
  {
    name: "Cable Curl (standing, single arm)",
    type: "isolation",
    primary: "biceps",
  },
  {
    name: "Cable Rope Hammer Curl",
    type: "isolation",
    primary: "biceps",
    secondary: ["forearms"],
  },
  { name: "Concentration Curl", type: "isolation", primary: "biceps" },
  { name: "Spider Curl", type: "isolation", primary: "biceps" },
  {
    name: "Reverse Curl",
    type: "isolation",
    primary: "biceps",
    secondary: ["forearms"],
  },

  // --- Triceps -------------------------------------------------------------
  {
    name: "Close-Grip Bench Press",
    type: "compound",
    primary: "triceps",
    secondary: ["chest", "front_delts"],
  },
  {
    name: "Weighted Dips (upright)",
    type: "compound",
    isBodyweightPlus: true,
    primary: "triceps",
    secondary: ["chest", "front_delts"],
  },
  {
    name: "Assisted Dip Machine",
    type: "compound",
    primary: "triceps",
    secondary: ["chest", "front_delts"],
  },
  { name: "Tricep Rope Pushdown", type: "isolation", primary: "triceps" },
  { name: "Tricep Bar Pushdown", type: "isolation", primary: "triceps" },
  { name: "Tricep Overhead Extension", type: "isolation", primary: "triceps" },
  {
    name: "Overhead Cable Extension (rope)",
    type: "isolation",
    primary: "triceps",
  },
  { name: "Skullcrusher (EZ-Bar)", type: "isolation", primary: "triceps" },
  { name: "Tricep Kickback", type: "isolation", primary: "triceps" },
  { name: "Tricep Extension Machine", type: "isolation", primary: "triceps" },

  // --- Quads ---------------------------------------------------------------
  {
    name: "Barbell Squat",
    type: "compound",
    primary: "quads",
    secondary: ["glutes", "lower_back"],
  },
  {
    name: "Front Squat",
    type: "compound",
    primary: "quads",
    secondary: ["glutes"],
  },
  {
    name: "Hack Squat",
    type: "compound",
    primary: "quads",
    secondary: ["glutes"],
  },
  {
    name: "Smith Machine Squat",
    type: "compound",
    primary: "quads",
    secondary: ["glutes"],
  },
  {
    name: "Leg Press",
    type: "compound",
    primary: "quads",
    secondary: ["glutes", "hamstrings"],
  },
  {
    name: "Bulgarian Split Squat",
    type: "compound",
    primary: "quads",
    secondary: ["glutes", "hamstrings"],
  },
  {
    name: "Walking Lunges",
    type: "compound",
    primary: "quads",
    secondary: ["glutes", "hamstrings"],
  },
  {
    name: "Reverse Lunges",
    type: "compound",
    primary: "quads",
    secondary: ["glutes", "hamstrings"],
  },
  {
    name: "Step-Ups",
    type: "compound",
    primary: "quads",
    secondary: ["glutes", "hamstrings"],
  },
  {
    name: "Goblet Squat",
    type: "compound",
    primary: "quads",
    secondary: ["glutes"],
  },
  {
    name: "Belt Squat",
    type: "compound",
    primary: "quads",
    secondary: ["glutes"],
  },
  { name: "Leg Extension", type: "isolation", primary: "quads" },
  { name: "Sissy Squat", type: "isolation", primary: "quads" },

  // --- Hamstrings & glutes -------------------------------------------------
  {
    name: "Romanian Deadlift",
    type: "compound",
    primary: "hamstrings",
    secondary: ["glutes", "lower_back"],
  },
  {
    name: "Stiff-Legged Deadlift",
    type: "compound",
    primary: "hamstrings",
    secondary: ["glutes", "lower_back"],
  },
  {
    name: "Sumo Deadlift",
    type: "compound",
    primary: "hamstrings",
    secondary: ["glutes", "lower_back", "upper_back"],
  },
  {
    name: "Good Morning",
    type: "compound",
    primary: "hamstrings",
    secondary: ["glutes", "lower_back"],
  },
  {
    name: "Hip Thrust",
    type: "compound",
    primary: "glutes",
    secondary: ["hamstrings"],
  },
  {
    name: "Glute Bridge Machine",
    type: "compound",
    primary: "glutes",
    secondary: ["hamstrings"],
  },
  {
    name: "Back Extension (45°)",
    type: "compound",
    primary: "lower_back",
    secondary: ["glutes", "hamstrings"],
  },
  { name: "Lying Leg Curl", type: "isolation", primary: "hamstrings" },
  { name: "Seated Leg Curl", type: "isolation", primary: "hamstrings" },
  { name: "Nordic Curl", type: "isolation", primary: "hamstrings" },
  {
    name: "Cable Kickback",
    type: "isolation",
    primary: "glutes",
    secondary: ["hamstrings"],
  },
  { name: "Hip Abduction Machine", type: "isolation", primary: "glutes" },
  { name: "Hip Adduction Machine", type: "isolation", primary: "adductors" },

  // --- Calves --------------------------------------------------------------
  { name: "Standing Calf Raise", type: "isolation", primary: "calves" },
  { name: "Seated Calf Raise", type: "isolation", primary: "calves" },
  { name: "Leg Press Calf Raise", type: "isolation", primary: "calves" },
  { name: "Smith Machine Calf Raise", type: "isolation", primary: "calves" },

  // --- Core ----------------------------------------------------------------
  { name: "Ab Machine", type: "isolation", primary: "abs" },
  { name: "Cable Crunch", type: "isolation", primary: "abs" },
  { name: "Hanging Leg Raise", type: "isolation", primary: "abs" },
  { name: "Captain's Chair Knee Raise", type: "isolation", primary: "abs" },
  { name: "Plank", type: "isolation", primary: "abs" },
  { name: "Pallof Press", type: "isolation", primary: "abs" },
  { name: "Russian Twist", type: "isolation", primary: "abs" },
  { name: "Ab Wheel Rollout", type: "isolation", primary: "abs" },
  { name: "Decline Sit-Up", type: "isolation", primary: "abs" },
  { name: "Woodchopper (Cable)", type: "isolation", primary: "abs" },
];

/**
 * Muscle tags for movements in the athlete's library that have no catalog
 * entry of the same name. Keys are exact names.
 */
export const LIBRARY_MUSCLE_TAGS: Record<string, MuscleTags> = {
  Dips: { primary: "triceps", secondary: ["chest", "front_delts"] },
  "Leg Curl": { primary: "hamstrings", secondary: [] },
  "Pull-Ups or Lat Pulldown": {
    primary: "lats",
    secondary: ["biceps", "upper_back"],
  },
  "Horizontal Cable Row": {
    primary: "upper_back",
    secondary: ["lats", "biceps", "rear_delts"],
  },
  "Rear Delt Fly (Machine/Cable)": {
    primary: "rear_delts",
    secondary: ["upper_back"],
  },
  "Smith Machine Bicep Curl": { primary: "biceps", secondary: ["forearms"] },
};

/** Normalized key for comparing exercise names across the library and catalog. */
function nameKey(name: string): string {
  return name.trim().toLowerCase();
}

// Later entries replace earlier ones with the same key, so a name in
// LIBRARY_MUSCLE_TAGS takes its tags from there, not from the catalog.
const TAGS_BY_KEY = new Map<string, MuscleTags>([
  ...EXERCISE_CATALOG.map(
    (e) =>
      [nameKey(e.name), { primary: e.primary, secondary: e.secondary ?? [] }] as const
  ),
  ...Object.entries(LIBRARY_MUSCLE_TAGS).map(
    ([name, tags]) => [nameKey(name), tags] as const
  ),
]);

/**
 * Muscle tags for an exercise name: an exact match after trimming and ignoring
 * case, in LIBRARY_MUSCLE_TAGS first, then in the catalog. No fuzzy matching —
 * "Hip Abduction Machine(Int)" is not "Hip Abduction Machine". Returns a fresh
 * object the caller may change.
 */
export function muscleTagsFor(name: string): MuscleTags | null {
  const tags = TAGS_BY_KEY.get(nameKey(name));
  return tags ? { primary: tags.primary, secondary: [...tags.secondary] } : null;
}

export type TagFillDecision = {
  id: string;
  name: string;
  action: "tag" | "keep" | "no-match";
  tags: MuscleTags | null;
};

/** A stored tag column holds nothing: null or "". */
function isTagEmpty(value: string | null): boolean {
  return value === null || value === "";
}

/**
 * What the tag fill script does with each library exercise: an exercise with
 * a primary or any secondary muscle set is kept as it is (never overwritten),
 * one with a match is tagged, the rest are reported as having no match.
 */
export function planTagFill(
  rows: {
    id: string;
    name: string;
    primaryMuscle: string | null;
    secondaryMuscles: string | null;
  }[]
): TagFillDecision[] {
  return rows.map(({ id, name, primaryMuscle, secondaryMuscles }) => {
    if (!isTagEmpty(primaryMuscle) || !isTagEmpty(secondaryMuscles)) {
      return { id, name, action: "keep", tags: null };
    }
    const tags = muscleTagsFor(name);
    return tags
      ? { id, name, action: "tag", tags }
      : { id, name, action: "no-match", tags: null };
  });
}

/**
 * Catalog suggestions for a picker query: entries matching `query` that aren't
 * already in the athlete's library. Pure, so the picker's filtering logic is
 * unit-testable without rendering.
 *
 * An empty query returns the first `limit` entries — the catalog is browsable,
 * not search-only.
 */
export function catalogSuggestions(
  query: string,
  libraryNames: Iterable<string>,
  limit = 8
): CatalogEntry[] {
  const taken = new Set([...libraryNames].map(nameKey));
  const q = query.trim().toLowerCase();
  const out: CatalogEntry[] = [];
  for (const entry of EXERCISE_CATALOG) {
    if (out.length >= limit) break;
    if (taken.has(nameKey(entry.name))) continue;
    if (q && !entry.name.toLowerCase().includes(q)) continue;
    out.push(entry);
  }
  return out;
}
