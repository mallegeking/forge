import { describe, it, expect } from "vitest";
import {
  EXERCISE_CATALOG,
  catalogSuggestions,
  muscleTagsFor,
  planTagFill,
  type CatalogEntry,
} from "./exercise-catalog";
import { isMuscle, type Muscle } from "./muscles";

describe("EXERCISE_CATALOG data hygiene", () => {
  it("has no duplicate names (case-insensitive)", () => {
    const seen = new Map<string, string>();
    const dupes: string[] = [];
    for (const e of EXERCISE_CATALOG) {
      const key = e.name.trim().toLowerCase();
      if (seen.has(key)) dupes.push(e.name);
      seen.set(key, e.name);
    }
    expect(dupes).toEqual([]);
  });

  it("has trimmed names and a valid type on every entry", () => {
    for (const e of EXERCISE_CATALOG) {
      expect(e.name).toBe(e.name.trim());
      expect(e.name.length).toBeGreaterThan(0);
      expect(["compound", "isolation"]).toContain(e.type);
    }
  });

  it("is big enough to be worth browsing", () => {
    expect(EXERCISE_CATALOG.length).toBeGreaterThanOrEqual(100);
  });
});

describe("catalogSuggestions", () => {
  const names = (entries: CatalogEntry[]) => entries.map((e) => e.name);

  it("matches on a substring of the name", () => {
    const out = names(catalogSuggestions("hack", []));
    expect(out).toContain("Hack Squat");
    expect(out.every((n) => n.toLowerCase().includes("hack"))).toBe(true);
  });

  it("is case- and whitespace-insensitive", () => {
    expect(names(catalogSuggestions("  HACK ", []))).toContain("Hack Squat");
  });

  it("hides entries already in the library, matched loosely on name", () => {
    const out = names(catalogSuggestions("hack", ["  hack squat  "]));
    expect(out).not.toContain("Hack Squat");
  });

  it("browses from the top when the query is empty", () => {
    const out = catalogSuggestions("", []);
    expect(out.length).toBe(8);
    expect(out[0]).toEqual(EXERCISE_CATALOG[0]);
  });

  it("caps the number of suggestions", () => {
    expect(catalogSuggestions("press", []).length).toBeLessThanOrEqual(8);
    expect(catalogSuggestions("press", [], 3).length).toBe(3);
  });

  it("returns nothing when the query matches no catalog entry", () => {
    expect(catalogSuggestions("zercher goblet nonsense", [])).toEqual([]);
  });

  it("carries the bodyweight-plus flag through for weighted lifts", () => {
    const [pullUps] = catalogSuggestions("Pull-Ups", []).filter(
      (e) => e.name === "Pull-Ups"
    );
    expect(pullUps.isBodyweightPlus).toBe(true);
  });
});

describe("EXERCISE_CATALOG muscle tags", () => {
  it("gives every entry a known primary", () => {
    const bad = EXERCISE_CATALOG.filter((e) => !isMuscle(e.primary));
    expect(bad.map((e) => e.name)).toEqual([]);
  });

  it("uses only known secondaries", () => {
    const bad = EXERCISE_CATALOG.filter(
      (e) => !(e.secondary ?? []).every((m) => isMuscle(m))
    );
    expect(bad.map((e) => e.name)).toEqual([]);
  });

  it("never lists the primary as a secondary", () => {
    const bad = EXERCISE_CATALOG.filter((e) =>
      (e.secondary ?? []).includes(e.primary)
    );
    expect(bad.map((e) => e.name)).toEqual([]);
  });

  it("never repeats a secondary", () => {
    const bad = EXERCISE_CATALOG.filter((e) => {
      const secondary = e.secondary ?? [];
      return new Set(secondary).size !== secondary.length;
    });
    expect(bad.map((e) => e.name)).toEqual([]);
  });
});

describe("muscleTagsFor", () => {
  const LIBRARY: [string, Muscle, Muscle[]][] = [
    ["Incline DB Press", "chest", ["front_delts", "triceps"]],
    ["Flat DB Press", "chest", ["front_delts", "triceps"]],
    ["Pec Deck / Machine Fly", "chest", ["front_delts"]],
    ["Seated DB Shoulder Press", "front_delts", ["side_delts", "triceps"]],
    ["Lateral Raise Machine", "side_delts", []],
    ["Tricep Rope Pushdown", "triceps", []],
    ["Tricep Overhead Extension", "triceps", []],
    ["Dips", "triceps", ["chest", "front_delts"]],
    ["Ab Machine", "abs", []],
    ["Hanging Leg Raise", "abs", []],
    ["Barbell Squat", "quads", ["glutes", "lower_back"]],
    ["Leg Press", "quads", ["glutes", "hamstrings"]],
    ["Leg Extension", "quads", []],
    ["Leg Curl", "hamstrings", []],
    ["Romanian Deadlift", "hamstrings", ["glutes", "lower_back"]],
    ["Hip Thrust", "glutes", ["hamstrings"]],
    ["Hip Abduction Machine", "glutes", []],
    ["Hip Adduction Machine", "adductors", []],
    ["Standing Calf Raise", "calves", []],
    ["Seated Calf Raise", "calves", []],
    ["Pull-Ups or Lat Pulldown", "lats", ["biceps", "upper_back"]],
    ["Landmine Row (narrow grip)", "upper_back", ["lats", "biceps", "rear_delts"]],
    ["Horizontal Cable Row", "upper_back", ["lats", "biceps", "rear_delts"]],
    ["Rear Delt Fly (Machine/Cable)", "rear_delts", ["upper_back"]],
    ["Reverse Pec Deck", "rear_delts", ["upper_back"]],
    ["Face Pulls", "rear_delts", ["upper_back"]],
    ["Smith Machine Bicep Curl", "biceps", ["forearms"]],
    ["Hammer Curl (DB)", "biceps", ["forearms"]],
    ["Cable Curl (standing, single arm)", "biceps", []],
  ];

  it("covers the whole athlete library", () => {
    expect(LIBRARY).toHaveLength(29);
  });

  it.each(LIBRARY)("tags %s", (name, primary, secondary) => {
    expect(muscleTagsFor(name)).toEqual({ primary, secondary });
  });

  it("matches after trimming and ignoring case", () => {
    expect(muscleTagsFor("  flat db press ")).toEqual({
      primary: "chest",
      secondary: ["front_delts", "triceps"],
    });
  });

  it("does not guess at near matches", () => {
    expect(muscleTagsFor("Hip Abduction Machine(Int)")).toBeNull();
  });
});

describe("planTagFill", () => {
  it("keeps a row that is already tagged, without tags", () => {
    expect(
      planTagFill([{ id: "a", name: "Leg Curl", primaryMuscle: "glutes", secondaryMuscles: null }])
    ).toEqual([{ id: "a", name: "Leg Curl", action: "keep", tags: null }]);
  });

  it("tags an untagged row that has a match", () => {
    expect(
      planTagFill([{ id: "b", name: "Leg Curl", primaryMuscle: null, secondaryMuscles: null }])
    ).toEqual([
      {
        id: "b",
        name: "Leg Curl",
        action: "tag",
        tags: { primary: "hamstrings", secondary: [] },
      },
    ]);
  });

  it("reports an untagged row without a match", () => {
    expect(
      planTagFill([{ id: "c", name: "Zercher Carry", primaryMuscle: null, secondaryMuscles: null }])
    ).toEqual([{ id: "c", name: "Zercher Carry", action: "no-match", tags: null }]);
  });

  it("keeps a row with secondaries set and no primary", () => {
    expect(
      planTagFill([{ id: "d", name: "Leg Curl", primaryMuscle: null, secondaryMuscles: "calves" }])
    ).toEqual([{ id: "d", name: "Leg Curl", action: "keep", tags: null }]);
  });

  it("treats empty strings as no tag", () => {
    expect(
      planTagFill([{ id: "e", name: "Leg Curl", primaryMuscle: "", secondaryMuscles: "" }])
    ).toEqual([
      {
        id: "e",
        name: "Leg Curl",
        action: "tag",
        tags: { primary: "hamstrings", secondary: [] },
      },
    ]);
  });
});
