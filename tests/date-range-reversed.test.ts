import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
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

describe("every report refuses a reversed range in the same words", () => {
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");
  const routes = [
    "src/app/api/accounting/journal/route.ts",
    "src/app/api/accounting/trial-balance/route.ts",
    "src/app/api/accounting/ledger/route.ts",
    "src/app/api/reports/company-treasury/route.ts",
  ];

  it("refuses it instead of answering with an empty report", () => {
    for (const route of routes) {
      const source = read(route);
      expect(source, route).toContain("if (period.reversed)");
      // Either the shared refusal or the code itself: the point is that the
      // route refuses, not that it spells the code in its own file.
      expect(source, route).toMatch(/reversedRangeBody|REVERSED_DATE_RANGE/);
    }
  });

  it("says the dates are the wrong way round, not «no data»", () => {
    const helper = read("src/lib/accounting/period-range.ts");
    expect(helper).toContain("المدى مقلوب");
    expect(helper).toContain("بدّل التاريخين");
  });
});

describe("the range says how it applies", () => {
  it("tells the reader it applies at once, so nobody waits for a button", () => {
    const filter = fs.readFileSync(path.join(process.cwd(), "src/components/DateRangeFilter.tsx"), "utf8");
    expect(filter).toContain('t("common.dateRangeAppliesAtOnce")');
    // The reversed warning wins: a swapped range never shows the cheerful hint.
    expect(filter).toContain("reversed ? (");
  });
});

describe("a refused range never leaves rows under the message", () => {
  it("the journal clears its rows, its total and its page count when the period is refused", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/accounting/journal/page.tsx"), "utf8");
    // The message said «مفيش نتائج» while the table still read «٧٢ قيد — صفحة ١ من ٣».
    expect(page).toMatch(/setEntries\(\[\]\);[\s\S]{0,400}setTotal\(0\);/);
    expect(page).toMatch(/setTotal\(0\);[\s\S]{0,200}setPages\(1\);/);
  });
});

describe("the journal refuses a reversed range on the screen itself", () => {
  it("clears the rows, the count and the page count before it fetches", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/accounting/journal/page.tsx"), "utf8");
    // The message appeared while «٧٦ قيد — صفحة ١ من ٤» stayed under it: the
    // screen now refuses the range itself, so the table cannot contradict it.
    expect(page).toMatch(/if \(from && to && from > to\)/);
    expect(page).toMatch(/setError\(t\("common.reversedDateRange"\)\)/);
    expect(page).toMatch(/setRows\(\[\]\);[\s\S]{0,120}setLedger\(null\);/);
  });
});
