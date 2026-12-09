import { describe, it, expect } from "vitest";
import { formatOneDecimal, joinWords } from "./format";

describe("joinWords", () => {
  it("joins parts with single spaces", () => {
    expect(joinWords("last trained", 3, "days ago")).toBe("last trained 3 days ago");
  });
  it("drops empty fragments, so a language can leave a prefix or suffix empty", () => {
    expect(joinWords("", "Pull", "jetzt starten?")).toBe("Pull jetzt starten?");
    expect(joinWords("Next up is", "Pull", "")).toBe("Next up is Pull");
  });
  it("keeps the number 0", () => {
    expect(joinWords("zuletzt vor", 0, "Tagen")).toBe("zuletzt vor 0 Tagen");
  });
});

describe("formatOneDecimal", () => {
  it("shows whole numbers without a decimal", () => {
    expect(formatOneDecimal(2)).toBe("2");
    expect(formatOneDecimal(0)).toBe("0");
  });
  it("keeps one decimal and drops a trailing .0", () => {
    expect(formatOneDecimal(10.5)).toBe("10.5");
    expect(formatOneDecimal(6.04)).toBe("6");
    expect(formatOneDecimal(12.25)).toBe("12.3");
  });
});
