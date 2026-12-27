import { describe, expect, it } from "vitest";
import { cashLinesAddUp, cashRemainders } from "@/lib/company-report-cash";

/**
 * مجموع البنود = الإجمالي، والإجمالي = كشف الخزينة.
 *
 * The cash position promises exactly that on the guides page, and it was false:
 * a voucher in a category the report does not enumerate — WORKSHOP, or EMPLOYEE
 * with no payment kind — was counted by no line and left the total. On company3
 * for 01–26/12 the report showed 512,109 in and 511,609 out beside a treasury
 * that moved 512,109 both ways, and reported a net of 500 where the cash netted
 * to zero.
 */
describe("the cash position lines add up to the treasury's totals", () => {
  it("puts the voucher no category names on its own line", () => {
    // The real numbers from the report.
    const classification = { classifiedIn: 512_109, classifiedOut: 511_609, totalIn: 512_109, totalOut: 512_109 };
    const { otherCashOut } = cashRemainders(classification);
    expect(otherCashOut).toBe(500);
    expect(cashLinesAddUp(classification)).toBe(true);
  });

  it("adds nothing when every voucher has a category", () => {
    const classification = { classifiedIn: 1_000, classifiedOut: 400, totalIn: 1_000, totalOut: 400 };
    expect(cashRemainders(classification)).toEqual({ otherCashIn: 0, otherCashOut: 0, overClassified: false });
    expect(cashLinesAddUp(classification)).toBe(true);
  });

  it("says so when the categories claim more than the box moved", () => {
    // The shape of the zeroed report: named lines larger than the total, so the
    // remainder would have been negative and cancelled the total it sits under.
    const classification = { classifiedIn: 600_000, classifiedOut: 511_609, totalIn: 512_109, totalOut: 512_109 };
    const { otherCashIn, overClassified } = cashRemainders(classification);
    expect(overClassified).toBe(true);
    expect(otherCashIn).toBeLessThan(0);
    // A remainder is what the categories did not name, so it can only be
    // positive; the report holds the line at nothing rather than printing this.
    expect(Math.max(0, otherCashIn)).toBe(0);
  });

  it("keeps the remainder on the side it belongs to", () => {
    const { otherCashIn, otherCashOut } = cashRemainders({
      classifiedIn: 100,
      classifiedOut: 200,
      totalIn: 350,
      totalOut: 200,
    });
    expect(otherCashIn).toBe(250);
    expect(otherCashOut).toBe(0);
  });

  it("holds for a month where everything was reversed", () => {
    const classification = { classifiedIn: 0, classifiedOut: 0, totalIn: 0, totalOut: 0 };
    expect(cashLinesAddUp(classification)).toBe(true);
  });
});
