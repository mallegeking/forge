import { describe, it, expect } from "vitest";
import {
  MUSCLES,
  isMuscle,
  parseMuscle,
  parseSecondaryMuscles,
  formatSecondaryMuscles,
} from "./muscles";

describe("isMuscle", () => {
  it("accepts every vocabulary key and nothing else", () => {
    for (const m of MUSCLES) expect(isMuscle(m)).toBe(true);
    expect(isMuscle("neck")).toBe(false);
    expect(isMuscle(null)).toBe(false);
    expect(isMuscle(3)).toBe(false);
  });
});

describe("parseMuscle", () => {
  it("returns a known key as is", () => {
    expect(parseMuscle("chest")).toBe("chest");
  });

  it("returns null for an unknown key or null", () => {
    expect(parseMuscle("neck")).toBeNull();
    expect(parseMuscle(null)).toBeNull();
  });
});

describe("parseSecondaryMuscles", () => {
  it("keeps input order and drops unknowns and repeats", () => {
    expect(parseSecondaryMuscles("triceps, front_delts,neck,triceps")).toEqual([
      "triceps",
      "front_delts",
    ]);
  });

  it("is empty for null or an empty string", () => {
    expect(parseSecondaryMuscles(null)).toEqual([]);
    expect(parseSecondaryMuscles("")).toEqual([]);
  });
});

describe("formatSecondaryMuscles", () => {
  it("writes vocabulary order, de-duplicated, without the primary", () => {
    expect(
      formatSecondaryMuscles(["triceps", "chest", "front_delts", "triceps"], "chest")
    ).toBe("front_delts,triceps");
  });

  it("is an empty string for none", () => {
    expect(formatSecondaryMuscles([], null)).toBe("");
  });
});
