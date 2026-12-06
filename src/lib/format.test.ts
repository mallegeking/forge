import { describe, it, expect } from "vitest";
import { joinWords } from "./format";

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
