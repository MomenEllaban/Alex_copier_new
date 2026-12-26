import { describe, expect, it } from "vitest";
import { isReversedRange } from "@/components/DateRangeFilter";

describe("a reversed date range is never a silent zero", () => {
  it("spots a start date after the end date", () => {
    expect(isReversedRange("2026-12-31", "2026-12-01")).toBe(true);
  });

  it("accepts a normal range, an open range, and no range at all", () => {
    expect(isReversedRange("2026-12-01", "2026-12-31")).toBe(false);
    expect(isReversedRange("2026-12-01", "")).toBe(false);
    expect(isReversedRange("", "2026-12-31")).toBe(false);
    expect(isReversedRange("", "")).toBe(false);
  });

  it("treats the same day on both sides as valid", () => {
    expect(isReversedRange("2026-12-26", "2026-12-26")).toBe(false);
  });
});
