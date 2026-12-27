import { describe, expect, it } from "vitest";
import { cashLinesAddUp, cashRemainders } from "@/lib/company-report-cash";

/**
 * A money report must never read zero because its own lines cancelled each other.
 *
 * The regression: the report's category lines were counted over every voucher,
 * including a voucher and its reversal, while the totals were counted over the
 * set with that pair removed. The lines came to 512,109 and the totals to 0, so
 * the remainder line carried -512,109 on the incoming side and +511,609 on the
 * outgoing side, and the report showed 0 in, 0 out, 0 net.
 *
 * The rule the code now holds: the categories and the totals are counted over the
 * same set, so the remainder is only ever what the categories did not name, and it
 * can never be negative.
 */
describe("the cash report's lines cannot cancel its totals", () => {
  it("leaves a non-negative remainder on both sides when the bases agree", () => {
    const result = cashRemainders({ classifiedIn: 511_609, classifiedOut: 511_109, totalIn: 512_109, totalOut: 511_609 });
    expect(result.otherCashIn).toBe(500);
    expect(result.otherCashOut).toBe(500);
    expect(result.overClassified).toBe(false);
    expect(cashLinesAddUp({ classifiedIn: 511_609, classifiedOut: 511_109, totalIn: 512_109, totalOut: 511_609 })).toBe(true);
  });

  it("flags the regression's own figures instead of printing a negative line", () => {
    const result = cashRemainders({ classifiedIn: 512_109, classifiedOut: 511_609, totalIn: 0, totalOut: 0 });
    expect(result.otherCashIn).toBe(-512_109);
    expect(result.otherCashOut).toBe(-511_609);
    expect(result.overClassified).toBe(true);
  });

  it("reconstructs the totals exactly, whatever the split", () => {
    const cases = [
      { classifiedIn: 0, classifiedOut: 0, totalIn: 0, totalOut: 0 },
      { classifiedIn: 1_000, classifiedOut: 400, totalIn: 1_000, totalOut: 400 },
      { classifiedIn: 1_000, classifiedOut: 400, totalIn: 1_250, totalOut: 650 },
    ];
    for (const figures of cases) {
      const { otherCashIn, otherCashOut } = cashRemainders(figures);
      expect(otherCashIn + figures.classifiedIn).toBeCloseTo(figures.totalIn, 2);
      expect(otherCashOut + figures.classifiedOut).toBeCloseTo(figures.totalOut, 2);
      expect(otherCashIn).toBeGreaterThanOrEqual(0);
      expect(otherCashOut).toBeGreaterThanOrEqual(0);
      expect(cashLinesAddUp(figures)).toBe(true);
    }
  });
});
